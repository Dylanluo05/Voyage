import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { HttpError } from '../middleware/error';
import { SavedPlace, type SavedSource } from '../models/SavedPlace';
import { tryUseLinkRead } from '../lib/aiQuota';
import { extractPlaces, type ExtractedPlace } from '../lib/placeExtractor';
import { MAX_SAVED_PLACES, dedupeKey, savePlace } from '../lib/savedPlaces';
import { parseSocialLink, readPost } from '../lib/socialLinks';

function ownerId(req: Request): Types.ObjectId {
  if (!req.user) throw new HttpError(401, 'Unauthenticated');
  return new Types.ObjectId(req.user.sub);
}

const UNSUPPORTED = 'Paste a link to a TikTok or Instagram post';

const placeFields = z.object({
  name: z.string().trim().min(1).max(200),
  address: z.string().trim().max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  googlePlaceId: z.string().trim().min(1).max(300).optional(),
});
const pinIsWhole = (p: { lat?: number; lng?: number }) => (p.lat === undefined) === (p.lng === undefined);
const PIN_MESSAGE = 'A pin needs both lat and lng';
const note = z.string().trim().max(500);

const createSchema = z.object({
  link: z.string().max(2000).optional(),
  places: z.array(placeFields.extend({ note: note.optional() }).refine(pinIsWhole, PIN_MESSAGE)).min(1).max(20),
});

const updateSchema = z
  .object({ note: note.optional(), place: placeFields.refine(pinIsWhole, PIN_MESSAGE).optional() })
  .refine((b) => b.note !== undefined || b.place !== undefined, 'Nothing to update');

const extractSchema = z
  .object({ link: z.string().max(2000).optional(), caption: z.string().trim().min(1).max(4000).optional() })
  .refine((b) => b.link || b.caption, 'Send a link or a caption');

export async function listSavedPlaces(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const places = await SavedPlace.find({ userId: ownerId(req) }).select('-dedupeKey -userId').sort({ createdAt: -1, _id: -1 }).lean();
    res.json(places);
  } catch (err) {
    next(err);
  }
}

export async function createSavedPlaces(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = ownerId(req);
    const { link, places } = createSchema.parse(req.body);
    const source = link ? parseSocialLink(link) : null;
    if (link && !source) throw new HttpError(400, UNSUPPORTED);
    if ((await SavedPlace.countDocuments({ userId })) + places.length > MAX_SAVED_PLACES) {
      throw new HttpError(400, `You can keep up to ${MAX_SAVED_PLACES} saved places. Remove some to add more.`);
    }

    const saved = [];
    let added = 0;
    for (const place of places) {
      const result = await savePlace(userId, place, source ?? undefined);
      const { dedupeKey: _key, userId: _user, ...view } = result.place.toObject();
      saved.push(view);
      if (result.created) added += 1;
    }
    res.status(201).json({ places: saved, added, alreadySaved: saved.length - added });
  } catch (err) {
    next(err);
  }
}

export async function updateSavedPlace(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = updateSchema.parse(req.body);
    const doc = await SavedPlace.findOne({ _id: req.params.id, userId: ownerId(req) });
    if (!doc) throw new HttpError(404, 'Saved place not found');
    if (body.note !== undefined) doc.note = body.note || undefined;
    if (body.place) {
      // Replaces the whole place, so an old address or pin can't linger beside a new name.
      const { name, address, lat, lng, googlePlaceId } = body.place;
      doc.set({ name, address, lat, lng, googlePlaceId, dedupeKey: dedupeKey(body.place, doc.sources[0]?.url) });
    }
    try {
      await doc.save();
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw new HttpError(409, 'You already saved that place');
      throw err;
    }
    const { dedupeKey: _key, userId: _user, ...view } = doc.toObject();
    res.json(view);
  } catch (err) {
    next(err);
  }
}

export async function deleteSavedPlace(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await SavedPlace.deleteOne({ _id: req.params.id, userId: ownerId(req) });
    if (result.deletedCount === 0) throw new HttpError(404, 'Saved place not found');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

/** Why no places came back. None of these are errors: the user can always carry on by hand. */
type NoPlaces = 'unreadable' | 'no_places' | 'limit' | 'ai_unavailable';

/**
 * Suggests places from a post link or a pasted caption. Saves nothing. A caption that can't be read
 * costs no allowance, and the link always comes back so it can still be saved.
 */
export async function extractFromPost(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = ownerId(req);
    const body = extractSchema.parse(req.body);
    let source: SavedSource | null = null;
    if (body.link) {
      source = parseSocialLink(body.link);
      if (!source) throw new HttpError(400, UNSUPPORTED);
    }
    let caption = body.caption ?? null;
    if (!caption && source && env.linkReadingEnabled) ({ source, caption } = await readPost(source));

    const reply = (places: ExtractedPlace[], reason?: NoPlaces) => res.json({ source, places, ...(reason && { reason }) });
    if (!caption) {
      reply([], 'unreadable');
      return;
    }
    if (!(await tryUseLinkRead(userId.toString()))) {
      reply([], 'limit');
      return;
    }
    let places: ExtractedPlace[];
    try {
      places = await extractPlaces(caption);
    } catch (err) {
      console.error('[saved places] extraction failed', err);
      reply([], 'ai_unavailable');
      return;
    }
    reply(places, places.length ? undefined : 'no_places');
  } catch (err) {
    next(err);
  }
}
