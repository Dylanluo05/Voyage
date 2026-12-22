import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { HttpError } from '../middleware/error';
import { SavedPlace, type SavedPlaceDoc } from '../models/SavedPlace';
import { Trip } from '../models/Trip';
import { User, type UserDoc } from '../models/User';
import { checkAndIncrementQuota } from '../lib/aiQuota';
import { roughly } from '../lib/areas';
import { validEmailLink } from '../lib/emailLinks';
import { sendWeeklyConfirmEmail } from '../lib/mailer';
import { PLACE_XP, checkCanEarn, judgeVisit, payForVisit } from '../lib/placeRewards';
import { savedPlaceViews } from '../lib/savedPlaces';
import { uploadedPhotoUrl } from '../lib/urls';

const CONFIRM_COOLDOWN_MS = 60 * 60 * 1000;

const uid = (req: Request) => new Types.ObjectId(req.user!.sub);

async function ownPlace(req: Request): Promise<SavedPlaceDoc> {
  const place = await SavedPlace.findOne({ _id: req.params.id, userId: uid(req) });
  if (!place) throw new HttpError(404, 'Saved place not found');
  return place;
}

const view = async (place: SavedPlaceDoc) => (await savedPlaceViews(place.userId, [place]))[0];

/** Marks a place as been, or undoes it. XP already paid stays paid, and is never paid again. */
export async function setBeen(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { been } = z.object({ been: z.boolean() }).parse(req.body);
    const place = await ownPlace(req);
    if (been !== (place.status === 'been')) {
      place.set(been ? { status: 'been', beenAt: new Date() } : { status: 'want', beenAt: undefined });
      await place.save();
    }
    res.json(await view(place));
  } catch (err) {
    next(err);
  }
}

/** Checks a photo from the place. If it passes, the photo goes on the card and pays a little XP, once. */
export async function addVisitPhoto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { photoUrl } = z.object({ photoUrl: uploadedPhotoUrl }).parse(req.body);
    const place = await ownPlace(req);
    if (place.status !== 'been') throw new HttpError(400, 'Mark the place as been first');
    if (place.lat === undefined) throw new HttpError(400, 'Find this place on the map first');
    await checkCanEarn(place.userId, place.dedupeKey, photoUrl);
    await checkAndIncrementQuota(req.user!.sub);
    let verdict: Awaited<ReturnType<typeof judgeVisit>>;
    try {
      verdict = await judgeVisit(photoUrl, { name: place.name, address: place.address });
    } catch (err) {
      console.error('[saved places] photo check failed', err);
      throw new HttpError(503, "We couldn't check your photo just now. Try again in a minute.");
    }
    if (!verdict.ok) throw new HttpError(400, `That photo didn't pass: ${verdict.why}`);
    const paid = await payForVisit(place.userId, place.dedupeKey, photoUrl);
    if (paid) {
      place.photoUrl = photoUrl;
      await place.save();
    }
    res.json({ place: await view(place), xpEarned: paid ? PLACE_XP : 0 });
  } catch (err) {
    next(err);
  }
}

/** "Did you make it?" after a trip: ticked places are marked as been, the rest go back to being unplanned. */
export async function reviewTrip(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { tripId, beenIds } = z
      .object({ tripId: z.string().refine((s) => Types.ObjectId.isValid(s), 'Invalid trip id'), beenIds: z.array(z.string()).max(500) })
      .parse(req.body);
    const userId = uid(req);
    const trip = await Trip.findOne({ _id: tripId, $or: [{ owner: userId }, { collaborators: userId }] }).select('endDate items.savedPlaceId').lean();
    if (!trip) throw new HttpError(404, 'Trip not found');
    if (trip.endDate > new Date()) throw new HttpError(400, "That trip isn't over yet");
    const inTrip = trip.items.map((i) => i.savedPlaceId).filter((id): id is Types.ObjectId => !!id);
    const been = inTrip.filter((id) => beenIds.includes(id.toString()));
    const missed = inTrip.filter((id) => !beenIds.includes(id.toString()));
    await SavedPlace.updateMany({ _id: { $in: been }, userId, status: 'want' }, { $set: { status: 'been', beenAt: new Date() } });
    await SavedPlace.updateMany({ _id: { $in: missed }, userId, status: 'want' }, { $addToSet: { missedTripIds: trip._id } });
    res.json(await savedPlaceViews(userId, await SavedPlace.find({ userId }).sort({ createdAt: -1, _id: -1 })));
  } catch (err) {
    next(err);
  }
}

// ── Weekly email and rough area ───────────────────────────────────────────

const SETTINGS_FIELDS = 'email emailVerified weeklyEmail rememberArea roughArea';

function settingsView(user: UserDoc) {
  const { on, confirmed } = user.weeklyEmail ?? {};
  return {
    available: env.weeklyEmailEnabled,
    weeklyEmail: on === undefined ? 'unasked' : !on ? 'off' : confirmed ? 'on' : 'unconfirmed',
    rememberArea: user.rememberArea ?? null,
  };
}

export async function getSavedSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await User.findById(uid(req)).select(SETTINGS_FIELDS);
    if (!user) throw new HttpError(404, 'User not found');
    res.json(settingsView(user));
  } catch (err) {
    next(err);
  }
}

const settingsSchema = z
  .object({
    weeklyEmail: z.boolean().optional(),
    rememberArea: z.boolean().optional(),
    area: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update');

export async function updateSavedSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = settingsSchema.parse(req.body);
    if (body.weeklyEmail && !env.weeklyEmailEnabled) throw new HttpError(400, 'The weekly email is not available yet');
    const user = await User.findById(uid(req)).select(SETTINGS_FIELDS);
    if (!user) throw new HttpError(404, 'User not found');

    let confirm = false;
    if (body.weeklyEmail !== undefined) {
      // Signing up doesn't prove an address is yours, so anyone unproven confirms by email first.
      const confirmed = !!user.weeklyEmail?.confirmed || user.emailVerified === true;
      const askedAt = user.weeklyEmail?.confirmSentAt?.getTime() ?? 0;
      confirm = body.weeklyEmail && !confirmed && Date.now() - askedAt > CONFIRM_COOLDOWN_MS;
      user.set('weeklyEmail.on', body.weeklyEmail);
      user.set('weeklyEmail.confirmed', confirmed);
      if (confirm) user.set('weeklyEmail.confirmSentAt', new Date());
    }
    if (body.rememberArea !== undefined) user.rememberArea = body.rememberArea;
    // The area is only used for the email, so it goes when either consent does.
    if (!user.weeklyEmail?.on) user.rememberArea = undefined;
    if (!user.rememberArea) user.roughArea = undefined;
    else if (body.area) user.roughArea = { ...roughly(body.area), updatedAt: new Date() };
    await user.save();

    if (confirm) {
      try {
        await sendWeeklyConfirmEmail(user.email, user.id);
      } catch (err) {
        console.error('[weekly email] confirmation not sent', err);
        await User.updateOne({ _id: user._id }, { $unset: { 'weeklyEmail.confirmSentAt': 1 } });
        throw new HttpError(503, "We couldn't send the confirmation email. Try again in a minute.");
      }
    }
    res.json(settingsView(user));
  } catch (err) {
    next(err);
  }
}

/** Links in emails. No sign-in: the signature is the permission. POST only, so mail scanners that open links change nothing. */
export async function followEmailLink(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { action } = z.object({ action: z.enum(['confirm', 'unsubscribe']) }).parse(req.params);
    const { u, t } = req.query;
    if (!validEmailLink(action, u, t)) throw new HttpError(400, 'This link is not valid');
    if (action === 'unsubscribe') await User.updateOne({ _id: u }, { $set: { 'weeklyEmail.on': false }, $unset: { rememberArea: 1, roughArea: 1 } });
    // Only finishes a request still open: an old confirm link must not undo an unsubscribe.
    else await User.updateOne({ _id: u, 'weeklyEmail.on': true }, { $set: { 'weeklyEmail.confirmed': true } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
