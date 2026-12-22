import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import { MAX_ITEMS_PER_TRIP, Trip, ItineraryItemData, PendingCollaboratorData } from '../models/Trip';
import { User } from '../models/User';
import { HttpError } from '../middleware/error';
import { searchTracks, getSpotifyAuthUrl } from '../lib/spotify';
import { interpretVibe } from '../lib/vibeInterpreter';
import { checkTripQuota, checkAndIncrementQuota } from '../lib/aiQuota';
import { addTripClient, removeTripClient } from '../lib/tripEvents';
import { createSseToken, consumeSseToken } from '../lib/sseTokens';
import { sendTripInviteEmail } from '../lib/mailer';
import { buildTripIcs, sanitizeFilename } from '../lib/calendar';
import { env } from '../config/env';
import { httpsUrl, uploadedPhotoUrl } from '../lib/urls';
import { tripLength } from '../lib/tripDates';

const MAX_LOG_PHOTOS_PER_TRIP = 200;
const MAX_PLAYLIST_TRACKS = 200;
const MAX_PUBLIC_TRIPS = 100;

const locationSchema = z
  .object({
    name: z.string().optional(),
    address: z.string().optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .optional();

const itemSchema = z.object({
  day: z.number().int().min(1),
  position: z.number().int().min(0).optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  title: z.string().min(1).max(200),
  notes: z.string().max(2000).optional(),
  location: locationSchema,
  imageUrl: httpsUrl.optional(),
  cost: z.number().min(0).max(1_000_000).optional(),
  category: z.enum(['food', 'activity', 'attraction']).optional(),
});

const reorderSchema = z.object({
  items: z
    .array(z.object({ itemId: z.string(), day: z.number().int().min(1), position: z.number().int().min(0) }))
    .min(0),
  groups: z
    .array(z.object({ groupId: z.string(), day: z.number().int().min(1), position: z.number().int().min(0) }))
    .optional(),
});

const tripBaseSchema = z.object({
  title: z.string().min(1).max(200),
  destination: z.string().min(1).max(200),
  destinationLat: z.number().min(-90).max(90).optional(),
  destinationLng: z.number().min(-180).max(180).optional(),
  startDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid startDate'),
  endDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid endDate'),
  description: z.string().max(1000).optional(),
});

const tripCreateSchema = tripBaseSchema.refine(
  (data) => new Date(data.endDate) >= new Date(data.startDate),
  { message: 'endDate must be on or after startDate', path: ['endDate'] }
);

const tripUpdateSchema = tripBaseSchema.partial();

function ownerId(req: Request): Types.ObjectId {
  if (!req.user) throw new HttpError(401, 'Unauthenticated');
  return new Types.ObjectId(req.user.sub);
}

// Filter matching trips the current user owns OR collaborates on
function accessFilter(req: Request, id: string) {
  const uid = ownerId(req);
  return { _id: id, $or: [{ owner: uid }, { collaborators: uid }] };
}

function ensureValidObjectId(id: string, label = 'id'): void {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(400, `Invalid ${label}`);
}

const COLLAB_POPULATE = [{ path: 'collaborators', select: 'name email' }, { path: 'owner', select: 'name email' }];

export async function listTrips(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const uid = ownerId(req);
    const trips = await Trip.find({ $or: [{ owner: uid }, { collaborators: uid }] })
      .sort({ startDate: 1 })
      .populate(COLLAB_POPULATE);
    res.json(
      trips.map((trip) => {
        const owner = trip.owner as unknown as { _id: Types.ObjectId };
        return owner._id.equals(uid) ? trip : { ...trip.toJSON(), pendingCollaborators: [] };
      })
    );
  } catch (err) {
    next(err);
  }
}

export async function createTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await checkTripQuota(req.user!.sub);
    const data = tripCreateSchema.parse(req.body);
    const trip = await Trip.create({
      owner: ownerId(req),
      title: data.title,
      destination: data.destination,
      destinationLat: data.destinationLat,
      destinationLng: data.destinationLng,
      startDate: new Date(data.startDate),
      endDate: new Date(data.endDate),
      description: data.description,
      items: [],
      collaborators: [],
    });
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function getTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id)).populate(COLLAB_POPULATE);
    if (!trip) throw new HttpError(404, 'Trip not found');
    const owner = trip.owner as unknown as { _id: Types.ObjectId };
    if (owner._id.equals(ownerId(req))) {
      res.json(trip);
    } else {
      res.json({ ...trip.toJSON(), pendingCollaborators: [] });
    }
  } catch (err) {
    next(err);
  }
}

export async function updateTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const data = tripUpdateSchema.parse(req.body);

    // Load, change and save the document (rather than findOneAndUpdate) so the dates can be checked
    // against what is stored, schema validators run, and the post-save hook tells connected
    // collaborators the trip changed.
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');

    const startDate = data.startDate ? new Date(data.startDate) : trip.startDate;
    const endDate = data.endDate ? new Date(data.endDate) : trip.endDate;
    if (endDate < startDate) throw new HttpError(400, 'endDate must be on or after startDate');

    const { startDate: _s, endDate: _e, ...rest } = data; // eslint-disable-line @typescript-eslint/no-unused-vars
    trip.set({ ...rest, startDate, endDate });
    // An outing is one day. Stretching it makes it a real trip, which needs room in the owner's plan.
    if (trip.isOuting && tripLength(trip) > 1) {
      await checkTripQuota(trip.owner.toString());
      trip.isOuting = false;
    }
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function deleteTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    // Only the owner can delete
    const result = await Trip.deleteOne({ _id: req.params.id, owner: ownerId(req) });
    if (result.deletedCount === 0) throw new HttpError(404, 'Trip not found');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function addItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const data = itemSchema.parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');

    if (trip.items.length >= MAX_ITEMS_PER_TRIP) throw new HttpError(400, `A trip can have at most ${MAX_ITEMS_PER_TRIP} items`);
    const sameDayCount = trip.items.filter((i) => i.day === data.day).length;
    const newItem: ItineraryItemData = {
      ...data,
      position: data.position ?? sameDayCount,
    };
    trip.items.push(newItem);
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function updateItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    ensureValidObjectId(req.params.itemId, 'item id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const item = trip.items.find((i) => i._id?.toString() === req.params.itemId);
    if (!item) throw new HttpError(404, 'Item not found');
    // Older items may hold an inline data: image; clients resend it unchanged on every edit.
    const body = { ...req.body };
    if (body.imageUrl && body.imageUrl === item.imageUrl) delete body.imageUrl;
    const data = itemSchema.partial().parse(body);
    Object.assign(item, data);
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function deleteItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    ensureValidObjectId(req.params.itemId, 'item id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const before = trip.items.length;
    trip.items = trip.items.filter((i) => i._id?.toString() !== req.params.itemId);
    if (trip.items.length === before) throw new HttpError(404, 'Item not found');
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function reorderItems(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const { items, groups } = reorderSchema.parse(req.body);

    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');

    const moveById = new Map(items.map((m) => [m.itemId, m]));
    for (const item of trip.items) {
      const move = moveById.get(item._id!.toString());
      if (move) {
        item.day = move.day;
        item.position = move.position;
      }
    }
    if (groups?.length) {
      const moveGroupById = new Map(groups.map((m) => [m.groupId, m]));
      for (const group of trip.groups) {
        const move = moveGroupById.get(group._id!.toString());
        if (move) {
          group.day = move.day;
          group.position = move.position;
          trip.items.forEach((item) => {
            if (item.groupId === group._id!.toString()) item.day = move.day;
          });
        }
      }
    }
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function createGroup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const { title, day, itemIds } = z.object({
      title: z.string().min(1),
      day: z.number().int().min(1),
      itemIds: z.array(z.string()).min(1),
    }).parse(req.body);

    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    if (!itemIds.some((id) => trip.items.some((i) => i._id?.toString() === id))) {
      throw new HttpError(400, 'None of those items are in this trip');
    }

    const dayTopCount = trip.groups.filter((g) => g.day === day).length +
      trip.items.filter((i) => i.day === day && !i.groupId).length;

    const groupEntry = { title, day, position: dayTopCount } as ItineraryItemData;
    trip.groups.push(groupEntry as never);
    await trip.save();

    const createdGroup = trip.groups[trip.groups.length - 1];
    const groupId = createdGroup._id!.toString();

    itemIds.forEach((itemId, idx) => {
      const item = trip.items.find((i) => i._id?.toString() === itemId);
      if (item) { item.groupId = groupId; item.position = idx; item.day = day; }
    });

    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) { next(err); }
}

export async function renameGroup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    ensureValidObjectId(req.params.groupId, 'group id');
    const { title } = z.object({ title: z.string().min(1) }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const group = trip.groups.find((g) => g._id?.toString() === req.params.groupId);
    if (!group) throw new HttpError(404, 'Group not found');
    group.title = title;
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) { next(err); }
}

export async function dissolveGroup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    ensureValidObjectId(req.params.groupId, 'group id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const groupIdx = trip.groups.findIndex((g) => g._id?.toString() === req.params.groupId);
    if (groupIdx === -1) throw new HttpError(404, 'Group not found');
    const gid = trip.groups[groupIdx]._id!.toString();
    trip.groups.splice(groupIdx, 1);
    trip.items.forEach((item) => { if (item.groupId === gid) { item.groupId = undefined; } });
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) { next(err); }
}

const ALLOWED_EMOJIS = new Set(['👍', '👎', '❤️', '🔥', '😂']);

export async function toggleReaction(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    ensureValidObjectId(req.params.itemId, 'item id');
    const { emoji } = z.object({ emoji: z.string().min(1) }).parse(req.body);
    if (!ALLOWED_EMOJIS.has(emoji)) throw new HttpError(400, 'Invalid emoji');

    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const item = trip.items.find((i) => i._id?.toString() === req.params.itemId);
    if (!item) throw new HttpError(404, 'Item not found');

    const uid = ownerId(req);
    const uidStr = uid.toString();
    if (!item.reactions) item.reactions = [];
    let reaction = item.reactions.find((r) => r.emoji === emoji);
    if (!reaction) {
      item.reactions.push({ emoji, userIds: [uid] });
    } else {
      const idx = reaction.userIds.findIndex((v) => v.toString() === uidStr);
      if (idx !== -1) {
        reaction.userIds.splice(idx, 1);
      } else {
        reaction.userIds.push(uid);
      }
    }
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function inviteCollaborator(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const { email } = z.object({ email: z.string().email() }).parse(req.body);

    // Only owner can invite
    const trip = await Trip.findOne({ _id: req.params.id, owner: ownerId(req) });
    if (!trip) throw new HttpError(404, 'Trip not found');

    const lowerEmail = email.toLowerCase();
    const invitee = await User.findOne({ email: lowerEmail });

    if (!invitee) {
      const existing = trip.pendingCollaborators.find((p) => p.email === lowerEmail);
      if (existing) {
        existing.invitedAt = new Date();
      } else {
        trip.pendingCollaborators.push({ email: lowerEmail, invitedAt: new Date() });
      }
      await trip.save();

      const inviter = await User.findById(ownerId(req)).select('name');
      try {
        await sendTripInviteEmail(lowerEmail, inviter?.name ?? 'Someone', trip.title);
      } catch (err) {
        console.error('[invite email]', err);
      }

      await trip.populate(COLLAB_POPULATE);
      res.json(trip);
      return;
    }

    if (invitee._id.equals(trip.owner)) {
      throw new HttpError(400, 'That user is already the trip owner');
    }
    if (trip.collaborators.some((c) => c.equals(invitee._id))) {
      throw new HttpError(400, 'That user is already a collaborator');
    }

    trip.collaborators.push(invitee._id);
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removeCollaborator(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    ensureValidObjectId(req.params.userId, 'user id');

    // Only owner can remove
    const trip = await Trip.findOne({ _id: req.params.id, owner: ownerId(req) });
    if (!trip) throw new HttpError(404, 'Trip not found');

    const before = trip.collaborators.length;
    trip.collaborators = trip.collaborators.filter(
      (c) => !c.equals(new Types.ObjectId(req.params.userId))
    ) as Types.DocumentArray<Types.ObjectId>;
    if (trip.collaborators.length === before) throw new HttpError(404, 'Collaborator not found');

    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removePendingCollaborator(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const email = decodeURIComponent(req.params.email).toLowerCase();

    // Only owner can cancel a pending invite
    const trip = await Trip.findOne({ _id: req.params.id, owner: ownerId(req) });
    if (!trip) throw new HttpError(404, 'Trip not found');

    const before = trip.pendingCollaborators.length;
    trip.pendingCollaborators = trip.pendingCollaborators.filter(
      (p) => p.email !== email
    ) as Types.DocumentArray<PendingCollaboratorData>;
    if (trip.pendingCollaborators.length === before) throw new HttpError(404, 'Pending invite not found');

    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function searchSpotify(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { q } = z.object({ q: z.string().min(1) }).parse(req.query);
    const tracks = await searchTracks(q);
    const results = tracks.map((t) => ({
      spotifyId: t.id,
      title: t.name,
      artist: t.artists.map((a) => a.name).join(', '),
      albumArt: t.album.images[0]?.url,
    }));
    res.json(results);
  } catch (err) {
    next(err);
  }
}

export async function addTrack(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const track = z.object({
      spotifyId: z.string().min(1),
      title: z.string().min(1),
      artist: z.string().min(1),
      albumArt: z.string().optional(),
    }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const alreadyAdded = trip.playlist.some((t) => t.spotifyId === track.spotifyId);
    if (alreadyAdded) throw new HttpError(409, 'Track already in playlist');
    if (trip.playlist.length >= MAX_PLAYLIST_TRACKS) throw new HttpError(400, `A playlist can have at most ${MAX_PLAYLIST_TRACKS} tracks`);
    trip.playlist.push({ ...track, addedBy: ownerId(req) });
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removeTrack(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const before = trip.playlist.length;
    trip.playlist = trip.playlist.filter(
      (t) => t._id?.toString() !== req.params.trackId
    ) as typeof trip.playlist;
    if (trip.playlist.length === before) throw new HttpError(404, 'Track not found');
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function recommendByVibe(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    await checkAndIncrementQuota(req.user!.sub);
    const { vibes } = z.object({ vibes: z.string().min(1).max(200) }).parse(req.query);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const suggestions = await interpretVibe(vibes, trip.destination);
    const settled = await Promise.allSettled(
      suggestions.map((s) => searchTracks(`${s.title} ${s.artist}`))
    );
    const results = settled
      .flatMap((r) => (r.status === 'fulfilled' ? r.value.slice(0, 1) : []))
      .map((t) => ({
        spotifyId: t.id,
        title: t.name,
        artist: t.artists.map((a) => a.name).join(', '),
        albumArt: t.album.images[0]?.url,
      }));
    res.json({ results });
  } catch (err) {
    next(err);
  }
}

// ── Share ──────────────────────────────────────────────────────────────────

const PUBLIC_ITEM_FIELDS = [
  '_id', 'day', 'position', 'startTime', 'endTime', 'title', 'notes', 'location', 'imageUrl', 'cost', 'category', 'reactions', 'groupId',
] as const;

/** Items as anonymous viewers see them: not which member's save or social post an item came from (D-009, D-033). */
function publicItems(items: ItineraryItemData[]) {
  return items.map((item) => Object.fromEntries(PUBLIC_ITEM_FIELDS.filter((f) => item[f] !== undefined).map((f) => [f, item[f]])));
}

export async function getPublicTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const trip = await Trip.findOne({ shareToken: req.params.token }).populate([
      { path: 'collaborators', select: 'name' },
      { path: 'owner', select: 'name' },
    ]);
    if (!trip) throw new HttpError(404, 'Trip not found');
    // Allow-list only what the share page shows. Budgets, expenses, bookings
    // (confirmation numbers) and member emails must never reach an anonymous viewer.
    res.json({
      _id: trip._id,
      title: trip.title,
      destination: trip.destination,
      destinationLat: trip.destinationLat,
      destinationLng: trip.destinationLng,
      description: trip.description,
      startDate: trip.startDate,
      endDate: trip.endDate,
      items: publicItems(trip.items),
      groups: trip.groups,
      owner: trip.owner,
      collaborators: trip.collaborators,
      shareToken: trip.shareToken,
      isPublic: trip.isPublic,
    });
  } catch (err) {
    next(err);
  }
}

// ── Trip log ───────────────────────────────────────────────────────────────

function extractCountryCode(destination: string): string | undefined {
  const last = destination.split(',').at(-1)?.trim().toLowerCase();
  const map: Record<string, string> = {
    'usa': 'US', 'united states': 'US', 'japan': 'JP', 'france': 'FR',
    'italy': 'IT', 'spain': 'ES', 'uk': 'GB', 'united kingdom': 'GB',
    'germany': 'DE', 'australia': 'AU', 'canada': 'CA', 'mexico': 'MX',
    'brazil': 'BR', 'china': 'CN', 'india': 'IN', 'thailand': 'TH',
    'indonesia': 'ID', 'portugal': 'PT', 'greece': 'GR', 'netherlands': 'NL',
    'switzerland': 'CH', 'austria': 'AT', 'sweden': 'SE', 'norway': 'NO',
    'denmark': 'DK', 'new zealand': 'NZ', 'south korea': 'KR', 'singapore': 'SG',
    'vietnam': 'VN', 'turkey': 'TR', 'egypt': 'EG', 'morocco': 'MA',
    'argentina': 'AR', 'peru': 'PE', 'colombia': 'CO', 'cuba': 'CU',
  };
  return last ? map[last] : undefined;
}

export async function markCompleted(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const { isCompleted } = z.object({ isCompleted: z.boolean() }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const memberIds = [trip.owner._id, ...trip.collaborators.map(c => c._id)];
    if (isCompleted && !trip.isCompleted) {
      await User.updateMany(
        { _id: { $in: memberIds }, 'badges.tripId': { $ne: trip._id } },
        { $push: { badges: { destination: trip.title, countryCode: extractCountryCode(trip.destination), source: 'auto', tripId: trip._id, awardedAt: new Date() } } }
      );
    }
    trip.isCompleted = isCompleted;
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function addLogPhoto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const { url, day, caption } = z.object({
      url: uploadedPhotoUrl,
      day: z.number().int().min(1).optional(),
      caption: z.string().max(300).optional(),
    }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    if (trip.log.photos.length >= MAX_LOG_PHOTOS_PER_TRIP) throw new HttpError(400, 'This trip has reached its photo limit');
    trip.log.photos.push({ url, day, caption, uploadedBy: ownerId(req), uploadedAt: new Date() });
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removeLogPhoto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const before = trip.log.photos.length;
    trip.log.photos = trip.log.photos.filter(
      (p) => p._id?.toString() !== req.params.photoId
    ) as typeof trip.log.photos;
    if (trip.log.photos.length === before) throw new HttpError(404, 'Photo not found');
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function rateItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    ensureValidObjectId(req.params.itemId, 'item id');
    const { rating } = z.object({ rating: z.number().int().min(1).max(5) }).parse(req.body);
    const uid = ownerId(req);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    // Only real items can be rated; otherwise any member could grow the trip document without limit.
    if (!trip.items.some((i) => i._id?.toString() === req.params.itemId)) throw new HttpError(404, 'Item not found');
    const itemId = new Types.ObjectId(req.params.itemId);
    const existing = trip.log.ratings.find(
      (r) => r.itemId.equals(itemId) && r.userId.equals(uid)
    );
    if (existing) {
      existing.rating = rating;
    } else {
      trip.log.ratings.push({ itemId, rating, userId: uid });
    }
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function addGuestPhoto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { url, day, caption } = z.object({
      url: uploadedPhotoUrl,
      day: z.number().int().min(1).optional(),
      caption: z.string().max(300).optional()
    }).parse(req.body);
    const trip = await Trip.findOne({ shareToken: req.params.shareToken });
    if (!trip) throw new HttpError(404, 'Trip not found');
    if (trip.log.photos.length >= MAX_LOG_PHOTOS_PER_TRIP) throw new HttpError(400, 'This trip has reached its photo limit');
    trip.log.photos.push({ url, day, caption, uploadedAt: new Date() });
    await trip.save();
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function updateBudget(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const { budget } = z.object({ budget: z.number().min(0) }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const uid = ownerId(req);
    const mine = trip.budgets.find((b) => b.userId.equals(uid));
    if (mine) {
      mine.amount = budget;
    } else {
      trip.budgets.push({ userId: uid, amount: budget });
    }
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

// ── Hotels and Flights ──────────────────────────────────────────────────────────────────
export async function addHotel(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const hotel = z.object({
      name: z.string().min(1),
      type: z.enum(["hotel", "airbnb", "hostel", "other"]),
      location: z.string().min(1),
      checkIn: z.string().min(1),
      checkOut: z.string().min(1),
      pricePerNight: z.number().min(0),
      guests: z.number().min(1),
      confirmationNumber: z.string().min(1).optional(),
      notes: z.string().min(1).max(300).optional(),
    }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    trip.hotels.push(hotel);
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removeHotel(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const before = trip.hotels.length;
    trip.hotels = trip.hotels.filter(
      (h) => h._id?.toString() !== req.params.hotelId
    ) as typeof trip.hotels;
    if (trip.hotels.length === before) throw new HttpError(404, 'Hotel not found');
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function updateDayAnchor(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const { day, startAddress, endAddress } = z.object({
      day: z.number().int().min(1),
      startAddress: z.string().max(300).optional(),
      endAddress: z.string().max(300).optional(),
    }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const idx = trip.dayAnchors.findIndex((a) => a.day === day);
    if (idx !== -1) {
      trip.dayAnchors[idx].startAddress = startAddress;
      trip.dayAnchors[idx].endAddress = endAddress;
    } else {
      trip.dayAnchors.push({ day, startAddress, endAddress });
    }
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function addFlight(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const flight = z.object({
      tripType: z.enum(["one-way", "round-trip"]),
      airline: z.string().min(1),
      flightNumber: z.string().min(1),
      departureAirport: z.string().min(1),
      arrivalAirport: z.string().min(1),
      departureTime: z.string().min(1),
      arrivalTime: z.string().min(1),
      returnDepartureTime: z.string().min(1).optional(),
      returnArrivalTime: z.string().min(1).optional(),
      passengers: z.number().min(1),
      cabinClass: z.enum(["economy", "premium-economy", "business", "first-class"]),
      price: z.number().min(0),
      confirmationNumber: z.string().min(1),
      notes: z.string().min(1).max(300).optional(),
    }).parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    trip.flights.push(flight);
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removeFlight(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const before = trip.flights.length;
    trip.flights = trip.flights.filter(
      (f) => f._id?.toString() !== req.params.flightId
    ) as typeof trip.flights;
    if (trip.flights.length === before) throw new HttpError(404, 'Flight not found');
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}


// ── Expenses ──────────────────────────────────────────────────────────────────
const expenseBodySchema = z.object({
  title: z.string().trim().min(1),
  amount: z.number().min(0),
  paidBy: z.object({ userId: z.string(), userName: z.string().min(1) }),
  splits: z.array(z.object({ userId: z.string(), userName: z.string().min(1), amount: z.number().min(0) })),
});

// Shared by add + edit: payer/splits must be trip members, unique, and sum to the total.
function validateExpenseBody(
  trip: { owner: Types.ObjectId; collaborators: Types.ObjectId[] },
  expense: z.infer<typeof expenseBodySchema>
): void {
  const memberIds = new Set([trip.owner.toString(), ...trip.collaborators.map(c => c.toString())]);
  if (!memberIds.has(expense.paidBy.userId)) throw new HttpError(400, 'Payer is not a trip member');
  if (expense.splits.length === 0) throw new HttpError(400, 'Select at least one person to split with');
  const splitIds = expense.splits.map(s => s.userId);
  if (new Set(splitIds).size !== splitIds.length) throw new HttpError(400, 'Duplicate person in split');
  if (!splitIds.every(id => memberIds.has(id))) throw new HttpError(400, 'Split includes a non-member');
  const splitTotal = expense.splits.reduce((sum, s) => sum + s.amount, 0);
  if (Math.abs(splitTotal - expense.amount) > 0.01 * expense.splits.length) {
    throw new HttpError(400, 'Split amounts must add up to the expense total');
  }
}

export async function addExpense(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const expense = expenseBodySchema.parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    validateExpenseBody(trip, expense);
    trip.expenses.push({
      title: expense.title,
      amount: expense.amount,
      paidBy: {
        userId: new Types.ObjectId(expense.paidBy.userId),
        userName: expense.paidBy.userName,
      },
      splits: expense.splits.map(s => ({
        userId: new Types.ObjectId(s.userId),
        userName: s.userName,
        amount: s.amount,
        settled: false,
      })),
    });
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function updateExpense(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const body = expenseBodySchema.parse(req.body);
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const expense = trip.expenses.find((e) => e._id?.toString() === req.params.expenseId);
    if (!expense) throw new HttpError(404, 'Expense not found');
    const currentUid = ownerId(req).toString();
    if (currentUid !== expense.paidBy.userId.toString() && currentUid !== trip.owner.toString()) {
      throw new HttpError(403, 'Only the payer or trip owner can edit this expense');
    }
    validateExpenseBody(trip, body);
    expense.title = body.title;
    expense.amount = body.amount;
    expense.paidBy = { userId: new Types.ObjectId(body.paidBy.userId), userName: body.paidBy.userName };
    expense.splits = body.splits.map(s => ({
      userId: new Types.ObjectId(s.userId),
      userName: s.userName,
      amount: s.amount,
      settled: false,
    })) as typeof expense.splits;
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removeExpense(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const before = trip.expenses.length;
    trip.expenses = trip.expenses.filter(
      (e) => e._id?.toString() !== req.params.expenseId
    ) as typeof trip.expenses;
    if (trip.expenses.length === before) throw new HttpError(404, 'Expense not found');
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

const paymentBodySchema = z.object({
  fromUserId: z.string(),
  toUserId: z.string(),
  amount: z.number().positive().max(1_000_000),
  note: z.string().trim().max(120).optional(),
});

export async function addPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const body = paymentBodySchema.parse(req.body);
    ensureValidObjectId(body.fromUserId, 'user id');
    ensureValidObjectId(body.toUserId, 'user id');
    const amount = Math.round(body.amount * 100) / 100;
    if (amount <= 0) throw new HttpError(400, 'Amount must be at least $0.01');
    if (body.fromUserId === body.toUserId) throw new HttpError(400, 'A payment needs two different people');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const memberIds = new Set([trip.owner.toString(), ...trip.collaborators.map(c => c.toString())]);
    if (!memberIds.has(body.fromUserId) || !memberIds.has(body.toUserId)) {
      throw new HttpError(400, 'Both people must be trip members');
    }
    const me = ownerId(req).toString();
    if (me !== body.fromUserId && me !== body.toUserId) {
      throw new HttpError(403, 'You can only record payments you sent or received');
    }
    trip.payments.push({
      fromUserId: new Types.ObjectId(body.fromUserId),
      toUserId: new Types.ObjectId(body.toUserId),
      amount,
      note: body.note || undefined,
      createdBy: ownerId(req),
    });
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.status(201).json(trip);
  } catch (err) {
    next(err);
  }
}

export async function removePayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) throw new HttpError(404, 'Trip not found');
    const payment = trip.payments.find(p => p._id?.toString() === req.params.paymentId);
    if (!payment) throw new HttpError(404, 'Payment not found');
    const me = ownerId(req).toString();
    const allowed = [payment.fromUserId, payment.toUserId, payment.createdBy].some(id => id.toString() === me);
    if (!allowed) throw new HttpError(403, 'Only people involved in a payment can delete it');
    trip.payments = trip.payments.filter(p => p._id?.toString() !== req.params.paymentId) as typeof trip.payments;
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function issueSseToken(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) { next(new HttpError(404, 'Trip not found')); return; }
    const token = createSseToken(ownerId(req).toString(), req.params.id);
    res.json({ token });
  } catch (err) {
    next(err);
  }
}

export async function getTripEvents(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { token } = req.query as { token?: string };
    if (!token || typeof token !== 'string') { res.status(401).json({ error: 'Unauthorized' }); return; }

    ensureValidObjectId(req.params.id, 'trip id');
    const userId = consumeSseToken(token, req.params.id);
    if (!userId) { res.status(401).json({ error: 'Invalid or expired token' }); return; }

    const trip = await Trip.findOne({
      _id: req.params.id,
      $or: [{ owner: userId }, { collaborators: userId }],
    }).select('_id');
    if (!trip) { res.status(404).json({ error: 'Trip not found' }); return; }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const tripId = trip._id.toString();
    addTripClient(tripId, res);

    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 30_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      removeTripClient(tripId, res);
    });
  } catch (err) {
    next(err);
  }
}

// ── Public trips feed ──────────────────────────────────────────────────────────────────
export async function publishTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const [trip, user] = await Promise.all([
      Trip.findOne(accessFilter(req, req.params.id)),
      User.findById(ownerId(req)).select('id')
    ]);
    if (!trip) throw new HttpError(404, 'Trip not found');
    if (!user) throw new HttpError(404, 'User not found');
    if (trip.owner.toString() !== user.id) throw new HttpError(400, 'Only owner can publish trip');
    trip.isPublic = !trip.isPublic;
    await trip.save();
    await trip.populate(COLLAB_POPULATE);
    res.json(trip);
  } catch (err) {
    next(err);
  }
}

export async function listPublicTrips(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { destination } = req.query;
    const safeDestination = destination ? String(destination).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null;
    const trips = await Trip.find({ isPublic: true, ...(safeDestination && { destination: new RegExp(safeDestination, 'i') }) }).select('title destination startDate endDate items owner shareToken')
      .sort({ updatedAt: -1 })
      .limit(MAX_PUBLIC_TRIPS);
    res.json(trips.map((trip) => ({ ...trip.toJSON(), items: publicItems(trip.items) })));
  } catch (err) {
    next(err);
  }
}

export async function exportPlaylist(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) { res.status(404).json({ error: 'Trip not found' }); return; }

    const redirectUri = `${req.protocol}://${req.get('host')}/api/spotify/callback`;
    // Signed so the callback (a plain browser redirect, no Authorization header)
    // can trust who requested the export without a forgeable raw JSON state param.
    const state = jwt.sign(
      { tripId: trip._id.toString(), userId: ownerId(req).toString(), native: req.query.native === '1' },
      env.jwtSecret,
      { expiresIn: '10m' }
    );
    const url = getSpotifyAuthUrl(state, redirectUri);
    res.json({ url });
  } catch (err) {
    next(err);
  }
}

export async function calendarExport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) {
      res.status(404).json({ error: 'Trip not found' });
      return;
    }

    const icsString = buildTripIcs(trip);
    const filename = `${sanitizeFilename(trip.title)}.ics`;

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(icsString);
  } catch (err) {
    next(err);
  }
}
