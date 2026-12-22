import { SavedPlace } from '../models/SavedPlace';
import { User, type UserDoc } from '../models/User';
import { NEARBY_KM, distanceKm, groupByArea, type Point } from './areas';
import { sendWeeklyPlacesEmail } from './mailer';
import { savedPlaceViews } from './savedPlaces';

const DAY_MS = 86_400_000;
/** Under a week, so a run that starts a little earlier than last time still sends. */
const MIN_GAP_MS = 6 * DAY_MS;
export const ROUGH_AREA_DAYS = 60;
const PLACES_PER_EMAIL = 3;

export interface WeeklyPick {
  near: boolean;
  places: Array<{ name: string; address?: string }>;
}

/** Up to three unplanned saves: near the stored rough area, or from the biggest area. A different set each week. */
export async function pickPlaces(user: Pick<UserDoc, '_id' | 'rememberArea' | 'roughArea'>, now: Date): Promise<WeeklyPick | null> {
  const saves = await SavedPlace.find({ userId: user._id, status: 'want', lat: { $exists: true }, lng: { $exists: true } }).sort({ createdAt: 1, _id: 1 });
  const open = (await savedPlaceViews(user._id, saves)).filter((p) => p.trips.length === 0) as Array<Point & { name: string; address?: string }>;
  if (open.length === 0) return null;
  const area = user.rememberArea && user.roughArea && now.getTime() - user.roughArea.updatedAt.getTime() < ROUGH_AREA_DAYS * DAY_MS ? user.roughArea : null;
  const close = area ? open.filter((p) => distanceKm(area, p) <= NEARBY_KM) : [];
  const pool = close.length ? close : groupByArea(open).sort((a, b) => b.length - a.length)[0];
  const start = (Math.floor(now.getTime() / (7 * DAY_MS)) * PLACES_PER_EMAIL) % pool.length;
  const places = [...pool.slice(start), ...pool.slice(0, start)].slice(0, PLACES_PER_EMAIL);
  return { near: close.length > 0, places: places.map(({ name, address }) => ({ name, address })) };
}

/** Deletes rough areas nobody has refreshed in 60 days. */
export async function expireRoughAreas(now: Date): Promise<number> {
  const res = await User.updateMany({ 'roughArea.updatedAt': { $lt: new Date(now.getTime() - ROUGH_AREA_DAYS * DAY_MS) } }, { $unset: { roughArea: 1 } });
  return res.modifiedCount;
}

/**
 * Sends this week's emails. Safe to run again: each person is claimed before sending, so nobody gets two in a
 * week, and released if sending fails, so a re-run picks them up. With `write` false it sends and stores nothing.
 */
export async function runWeeklyEmails({ write, now = new Date(), pauseMs = 600 }: { write: boolean; now?: Date; pauseMs?: number }) {
  const result = { due: 0, sent: 0, nothingToShow: 0, failed: 0, areasExpired: write ? await expireRoughAreas(now) : 0 };
  const cutoff = new Date(now.getTime() - MIN_GAP_MS);
  const due = {
    'weeklyEmail.on': true,
    'weeklyEmail.confirmed': true,
    $or: [{ 'weeklyEmail.lastSentAt': { $exists: false } }, { 'weeklyEmail.lastSentAt': { $lt: cutoff } }],
  };
  // Ids up front: sending is slow, and a database cursor left waiting between emails can time out.
  for (const { _id } of await User.find(due).select('_id').lean()) {
    result.due += 1;
    const user = await User.findById(_id).select('email weeklyEmail rememberArea roughArea');
    const pick = user && (await pickPlaces(user, now));
    if (!user || !pick) {
      result.nothingToShow += 1;
      continue;
    }
    if (!write) continue;
    const before = user.weeklyEmail?.lastSentAt;
    // Re-checks `due`, so someone who just unsubscribed, or another run, is respected.
    const claimed = await User.updateOne({ _id, ...due }, { $set: { 'weeklyEmail.lastSentAt': now } });
    if (claimed.modifiedCount === 0) continue;
    try {
      await sendWeeklyPlacesEmail(user.email, _id.toString(), pick, `weekly-${_id}-${now.toISOString().slice(0, 10)}`);
      result.sent += 1;
    } catch (err) {
      result.failed += 1;
      console.error('[weekly email] not sent', err);
      await User.updateOne({ _id }, before ? { $set: { 'weeklyEmail.lastSentAt': before } } : { $unset: { 'weeklyEmail.lastSentAt': 1 } });
    }
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs)); // stay under Resend's rate limit
  }
  return result;
}
