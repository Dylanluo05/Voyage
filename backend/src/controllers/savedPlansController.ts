import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { HttpError } from '../middleware/error';
import { SavedPlace, type SavedPlaceDoc } from '../models/SavedPlace';
import { MAX_ITEMS_PER_TRIP, Trip, type ItineraryItemData } from '../models/Trip';
import { checkAndIncrementQuota, checkOutingLimit, checkTripQuota } from '../lib/aiQuota';
import { draftPlan, spreadPlaces, type DraftItem } from '../lib/planDraft';
import { tripLength } from '../lib/tripDates';

const MAX_PLAN_PLACES = 20;
const MAX_PLAN_DAYS = 30;

const objectId = z.string().refine((s) => Types.ObjectId.isValid(s), 'Invalid place id');
const unique = (ids: string[]) => new Set(ids).size === ids.length;
const placeIds = z.array(objectId).min(1).max(MAX_PLAN_PLACES).refine(unique, 'Each place can only be planned once');

/** A calendar day, stored as UTC midnight like every trip date. */
const calendarDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s), 'Invalid date')
  .transform((s) => new Date(s));

const draftSchema = z.object({ placeIds, days: z.number().int().min(1).max(MAX_PLAN_DAYS) });

const planSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    destination: z.string().trim().min(1).max(200),
    startDate: calendarDay,
    endDate: calendarDay,
    items: z
      .array(
        z.object({
          placeId: objectId,
          day: z.number().int().min(1),
          startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
          category: z.enum(['food', 'activity', 'attraction']).optional(),
        }),
      )
      .min(1)
      .max(MAX_PLAN_PLACES)
      .refine((items) => unique(items.map((i) => i.placeId)), 'Each place can only be planned once'),
  })
  .refine((p) => p.endDate >= p.startDate, 'The end date must be on or after the start date')
  .refine((p) => tripLength(p) <= MAX_PLAN_DAYS, `A plan can be up to ${MAX_PLAN_DAYS} days long`)
  .refine((p) => p.items.every((i) => i.day <= tripLength(p)), 'A place is on a day outside the plan');

const addSchema = z.object({ tripId: objectId, day: z.number().int().min(1), placeIds });

/** The user's own places in the order asked for. One that is missing or someone else's is a 404. */
async function ownPlaces(req: Request, ids: string[]): Promise<SavedPlaceDoc[]> {
  const found = await SavedPlace.find({ _id: { $in: ids }, userId: req.user!.sub });
  const byId = new Map(found.map((p) => [p._id.toString(), p]));
  return ids.map((id) => {
    const place = byId.get(id);
    if (!place) throw new HttpError(404, 'Saved place not found');
    return place;
  });
}

/** What the trip's members see. The private note is deliberately left behind (D-033). */
function toItem(place: SavedPlaceDoc, day: number, position: number, extra: Partial<DraftItem> = {}): ItineraryItemData {
  const source = place.sources[0];
  return {
    day,
    position,
    title: place.name,
    startTime: extra.startTime,
    category: extra.category,
    location: { name: place.name, address: place.address, lat: place.lat, lng: place.lng },
    source: source && { platform: source.platform, url: source.url },
    savedPlaceId: place._id,
  };
}

/** Suggests a day for each place. Creates nothing. Without AI (limit reached or down) it still returns a simple plan. */
export async function draftSavedPlan(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { placeIds: ids, days } = draftSchema.parse(req.body);
    const places = (await ownPlaces(req, ids)).map((p) => ({ id: p._id.toString(), name: p.name, address: p.address, lat: p.lat, lng: p.lng }));
    const simple = (reason?: 'limit' | 'ai_unavailable') => res.json({ items: spreadPlaces(places, days), ...(reason && { reason }) });
    if (places.length === 1) {
      simple(); // nothing to arrange, so nothing to charge for
      return;
    }
    try {
      await checkAndIncrementQuota(req.user!.sub);
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 429) throw err;
      simple('limit');
      return;
    }
    let items: DraftItem[] | null = null;
    try {
      items = await draftPlan(places, days);
    } catch (err) {
      console.error('[saved places] draft failed', err);
    }
    if (items) res.json({ items });
    else simple('ai_unavailable');
  } catch (err) {
    next(err);
  }
}

/** Creates the trip the user reviewed. One day makes it an outing, which has its own limit. */
export async function createSavedPlan(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const plan = planSchema.parse(req.body);
    const places = await ownPlaces(req, plan.items.map((i) => i.placeId));
    const isOuting = tripLength(plan) === 1;
    await (isOuting ? checkOutingLimit(req.user!.sub) : checkTripQuota(req.user!.sub));

    const perDay = new Map<number, number>();
    const items = plan.items.map((item, i) => {
      const position = perDay.get(item.day) ?? 0;
      perDay.set(item.day, position + 1);
      return toItem(places[i], item.day, position, item);
    });
    const pinned = places.find((p) => p.lat !== undefined);
    const trip = await Trip.create({
      owner: req.user!.sub,
      title: plan.title,
      destination: plan.destination,
      destinationLat: pinned?.lat,
      destinationLng: pinned?.lng,
      startDate: plan.startDate,
      endDate: plan.endDate,
      isOuting,
      items,
    });
    res.status(201).json({ _id: trip._id, title: trip.title, isOuting });
  } catch (err) {
    next(err);
  }
}

/** Adds places to one day of a trip the user owns or collaborates on. Ones already in it are skipped. */
export async function addSavedToTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { tripId, day, placeIds: ids } = addSchema.parse(req.body);
    const places = await ownPlaces(req, ids);
    const userId = req.user!.sub;
    const trip = await Trip.findOne({ _id: tripId, $or: [{ owner: userId }, { collaborators: userId }] });
    if (!trip) throw new HttpError(404, 'Trip not found');
    if (day > tripLength(trip)) throw new HttpError(400, 'That day is outside the trip');

    const present = new Set(trip.items.map((i) => i.savedPlaceId?.toString()));
    const fresh = places.filter((p) => !present.has(p._id.toString()));
    if (trip.items.length + fresh.length > MAX_ITEMS_PER_TRIP) throw new HttpError(400, `A trip can have at most ${MAX_ITEMS_PER_TRIP} items`);
    // Same rule as adding by hand: the day's cards and groups share one ordering, new ones go last.
    const last = [...trip.items, ...trip.groups].reduce((max, x) => (x.day === day ? Math.max(max, x.position) : max), -1);
    fresh.forEach((p, i) => trip.items.push(toItem(p, day, last + 1 + i)));
    if (fresh.length) await trip.save();
    res.json({ _id: trip._id, title: trip.title, added: fresh.length, alreadyThere: places.length - fresh.length });
  } catch (err) {
    next(err);
  }
}
