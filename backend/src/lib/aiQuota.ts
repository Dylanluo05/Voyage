import { User, Plan } from '../models/User';
import { HttpError } from '../middleware/error';

export interface TierConfig {
  aiRequestsPerDay: number;   // -1 = unlimited
  linkReadsPerDay: number;    // TikTok/Instagram posts read for Saved places
  maxTrips: number;           // -1 = unlimited
  label: string;
  price: number;              // USD/month, 0 = free
}

export const TIER_CONFIG: Record<Plan, TierConfig> = {
  free:         { aiRequestsPerDay: 5,   linkReadsPerDay: 10,  maxTrips: 3,  label: 'Free',         price: 0     },
  explorer:     { aiRequestsPerDay: 30,  linkReadsPerDay: 30,  maxTrips: 15, label: 'Explorer',     price: 4.99  },
  pro:          { aiRequestsPerDay: 100, linkReadsPerDay: 100, maxTrips: -1, label: 'Pro',          price: 9.99  },
  globetrotter: { aiRequestsPerDay: 500, linkReadsPerDay: 200, maxTrips: -1, label: 'Globetrotter', price: 19.99 },
};

function nextMidnightUTC(): Date {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d;
}

import { env } from '../config/env';
const ADMIN_EMAILS = env.adminEmails;

export async function checkAndIncrementQuota(userId: string): Promise<{ remaining: number; resetAt: Date }> {
  const initial = await User.findById(userId).select('aiUsage email');
  if (!initial) throw new HttpError(401, 'User not found');

  if (ADMIN_EMAILS.has(initial.email)) return { remaining: -1, resetAt: new Date(0) };

  const now = new Date();
  const plan: Plan = (initial.aiUsage?.plan as Plan) ?? 'free';
  const { aiRequestsPerDay, label } = TIER_CONFIG[plan];

  // Roll the daily window forward if it has passed. Safe to run redundantly
  // under concurrent requests — worst case this no-ops on the loser.
  if (!initial.aiUsage || initial.aiUsage.resetAt <= now) {
    await User.updateOne(
      { _id: userId, $or: [{ 'aiUsage.resetAt': { $lte: now } }, { aiUsage: { $exists: false } }] },
      { $set: { 'aiUsage.count': 0, 'aiUsage.resetAt': nextMidnightUTC(), 'aiUsage.plan': plan } }
    );
  }

  // Atomic check-and-increment: the filter and the $inc happen as one
  // MongoDB operation, so two concurrent requests can't both slip past the
  // limit the way a separate read-then-write would allow.
  const filter =
    aiRequestsPerDay === -1
      ? { _id: userId }
      : { _id: userId, 'aiUsage.count': { $lt: aiRequestsPerDay } };

  const updated = await User.findOneAndUpdate(
    filter,
    { $inc: { 'aiUsage.count': 1 } },
    { new: true, select: 'aiUsage' }
  );

  if (!updated) {
    throw new HttpError(429,
      `Daily AI limit reached (${aiRequestsPerDay}/day on the ${label} plan). Upgrade for more requests.`
    );
  }

  const remaining = aiRequestsPerDay === -1 ? -1 : aiRequestsPerDay - updated.aiUsage.count;
  return { remaining, resetAt: updated.aiUsage.resetAt };
}

/**
 * Uses one of today's link reads (Saved places), or returns false when none are left. Kept apart from
 * the AI allowance so that saving places never uses up someone's trip chat (D-032).
 */
export async function tryUseLinkRead(userId: string): Promise<boolean> {
  const user = await User.findById(userId).select('aiUsage.plan email');
  if (!user) throw new HttpError(401, 'User not found');
  if (ADMIN_EMAILS.has(user.email)) return true;

  const now = new Date();
  await User.updateOne(
    { _id: userId, $or: [{ linkReads: { $exists: false } }, { 'linkReads.resetAt': { $lte: now } }] },
    { $set: { linkReads: { count: 0, resetAt: nextMidnightUTC() } } }
  );
  // Same pattern as checkAndIncrementQuota: the check and the increment are one operation.
  const { linkReadsPerDay } = TIER_CONFIG[user.aiUsage?.plan ?? 'free'];
  const used = await User.updateOne(
    { _id: userId, 'linkReads.count': { $lt: linkReadsPerDay } },
    { $inc: { 'linkReads.count': 1 } }
  );
  return used.modifiedCount === 1;
}

export async function checkTripQuota(userId: string): Promise<void> {
  const user = await User.findById(userId).select('aiUsage email');
  if (!user) throw new HttpError(401, 'User not found');

  if (ADMIN_EMAILS.has(user.email)) return;

  const plan: Plan = (user.aiUsage?.plan as Plan) ?? 'free';
  const { maxTrips, label } = TIER_CONFIG[plan];
  if (maxTrips === -1) return;

  const { Trip } = await import('../models/Trip');
  const count = await Trip.countDocuments({ owner: userId, isOuting: { $ne: true } });
  if (count >= maxTrips) {
    throw new HttpError(403,
      `Trip limit reached (${maxTrips} trips on the ${label} plan). Upgrade to create more trips.`
    );
  }
}

export const MAX_OPEN_OUTINGS = 10;

/** Outings don't count as trips on any plan, so this cap on upcoming ones is what stops abuse. */
export async function checkOutingLimit(userId: string): Promise<void> {
  const { Trip } = await import('../models/Trip');
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const open = await Trip.countDocuments({ owner: userId, isOuting: true, endDate: { $gte: today } });
  if (open >= MAX_OPEN_OUTINGS) {
    throw new HttpError(403, `You already have ${MAX_OPEN_OUTINGS} outings coming up. Go on one, or delete one, to plan another.`);
  }
}

export async function getQuotaStatus(userId: string): Promise<{
  plan: Plan;
  used: number;
  aiRequestsPerDay: number;
  remaining: number;
  maxTrips: number;
  resetAt: Date;
}> {
  const user = await User.findById(userId).select('aiUsage email');
  if (!user) throw new HttpError(401, 'User not found');

  if (ADMIN_EMAILS.has(user.email)) {
    return { plan: 'globetrotter', used: 0, aiRequestsPerDay: -1, remaining: -1, maxTrips: -1, resetAt: new Date(0) };
  }

  const now = new Date();
  const usage = user.aiUsage ?? { count: 0, resetAt: now, plan: 'free' as Plan };
  const plan: Plan = (usage.plan as Plan) ?? 'free';
  const { aiRequestsPerDay, maxTrips } = TIER_CONFIG[plan];
  const count = usage.resetAt <= now ? 0 : usage.count;

  return {
    plan,
    used: count,
    aiRequestsPerDay,
    remaining: aiRequestsPerDay === -1 ? -1 : Math.max(0, aiRequestsPerDay - count),
    maxTrips,
    resetAt: usage.resetAt,
  };
}
