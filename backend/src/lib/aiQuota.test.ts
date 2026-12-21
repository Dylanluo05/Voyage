import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Trip } from '../models/Trip';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { TIER_CONFIG, checkAndIncrementQuota, checkTripQuota, getQuotaStatus } from './aiQuota';

const makeUser = (over: Record<string, unknown> = {}) =>
  User.create({ email: `u${Math.random().toString(36).slice(2)}@example.com`, name: 'U', ...over });

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(clearDb);

describe('TIER_CONFIG', () => {
  it('only gets more generous as the plan goes up', () => {
    const order = ['free', 'explorer', 'pro', 'globetrotter'] as const;
    for (let i = 1; i < order.length; i++) {
      expect(TIER_CONFIG[order[i]].aiRequestsPerDay).toBeGreaterThan(TIER_CONFIG[order[i - 1]].aiRequestsPerDay);
      expect(TIER_CONFIG[order[i]].price).toBeGreaterThan(TIER_CONFIG[order[i - 1]].price);
    }
  });
});

describe('checkAndIncrementQuota', () => {
  it('counts each request and reports how many are left', async () => {
    const u = await makeUser();
    expect((await checkAndIncrementQuota(u.id)).remaining).toBe(4);
    expect((await checkAndIncrementQuota(u.id)).remaining).toBe(3);
    expect((await User.findById(u.id))?.aiUsage.count).toBe(2);
  });

  it('refuses the request after the daily limit, naming the plan', async () => {
    const u = await makeUser();
    for (let i = 0; i < 5; i++) await checkAndIncrementQuota(u.id);
    await expect(checkAndIncrementQuota(u.id)).rejects.toMatchObject({ status: 429, message: expect.stringContaining('Free plan') });
    expect((await User.findById(u.id))?.aiUsage.count).toBe(5);
  });

  it('cannot be beaten by firing many requests at once (the limit check and the count are one atomic step)', async () => {
    const u = await makeUser();
    const results = await Promise.allSettled(Array.from({ length: 25 }, () => checkAndIncrementQuota(u.id)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(20);
    expect((await User.findById(u.id))?.aiUsage.count).toBe(5);
  });

  it('applies the limit of the user\'s plan', async () => {
    const u = await makeUser({ aiUsage: { plan: 'explorer', count: 0, resetAt: new Date(Date.now() + 3_600_000) } });
    for (let i = 0; i < 30; i++) await checkAndIncrementQuota(u.id);
    await expect(checkAndIncrementQuota(u.id)).rejects.toMatchObject({ status: 429 });
  });

  it('starts a fresh day once the reset time has passed', async () => {
    const u = await makeUser({ aiUsage: { plan: 'free', count: 5, resetAt: new Date(Date.now() - 1000) } });
    const r = await checkAndIncrementQuota(u.id);
    expect(r.remaining).toBe(4);
    expect(r.resetAt.getTime()).toBeGreaterThan(Date.now());
    expect((await User.findById(u.id))?.aiUsage.count).toBe(1);
  });

  it('resets at the next UTC midnight', async () => {
    const u = await makeUser({ aiUsage: { plan: 'free', count: 5, resetAt: new Date(Date.now() - 1000) } });
    const { resetAt } = await checkAndIncrementQuota(u.id);
    expect(resetAt.getUTCHours()).toBe(0);
    expect(resetAt.getUTCMinutes()).toBe(0);
    expect(resetAt.getTime() - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
  });

  it('never limits an admin, and does not count their requests', async () => {
    const admin = await makeUser({ email: 'admin@example.com' });
    for (let i = 0; i < 20; i++) expect((await checkAndIncrementQuota(admin.id)).remaining).toBe(-1);
    expect((await User.findById(admin.id))?.aiUsage.count).toBe(0);
  });

  it('answers 401 for an account that no longer exists', async () => {
    await expect(checkAndIncrementQuota('507f1f77bcf86cd799439011')).rejects.toMatchObject({ status: 401 });
  });
});

describe('checkTripQuota', () => {
  const addTrips = (owner: string, n: number) =>
    Trip.insertMany(Array.from({ length: n }, (_, i) => ({ owner, title: `T${i}`, destination: 'X', startDate: new Date(), endDate: new Date() })));

  it('allows a free user up to 3 trips', async () => {
    const u = await makeUser();
    await addTrips(u.id, 2);
    await expect(checkTripQuota(u.id)).resolves.toBeUndefined();
    await addTrips(u.id, 1);
    await expect(checkTripQuota(u.id)).rejects.toMatchObject({ status: 403 });
  });

  it('counts only trips the user owns, not ones shared with them', async () => {
    const u = await makeUser();
    const other = await makeUser();
    await Trip.insertMany(Array.from({ length: 5 }, (_, i) => ({ owner: other.id, collaborators: [u.id], title: `S${i}`, destination: 'X', startDate: new Date(), endDate: new Date() })));
    await expect(checkTripQuota(u.id)).resolves.toBeUndefined();
  });

  it('has no cap for pro, and 15 for explorer', async () => {
    const pro = await makeUser({ aiUsage: { plan: 'pro', count: 0, resetAt: new Date() } });
    await addTrips(pro.id, 20);
    await expect(checkTripQuota(pro.id)).resolves.toBeUndefined();
    const explorer = await makeUser({ aiUsage: { plan: 'explorer', count: 0, resetAt: new Date() } });
    await addTrips(explorer.id, 15);
    await expect(checkTripQuota(explorer.id)).rejects.toMatchObject({ status: 403 });
  });
});

describe('getQuotaStatus', () => {
  it('reports used and remaining', async () => {
    const u = await makeUser();
    await checkAndIncrementQuota(u.id);
    expect(await getQuotaStatus(u.id)).toMatchObject({ plan: 'free', used: 1, remaining: 4, aiRequestsPerDay: 5, maxTrips: 3 });
  });

  it('shows a lapsed window as zero used', async () => {
    const u = await makeUser({ aiUsage: { plan: 'free', count: 5, resetAt: new Date(Date.now() - 1000) } });
    expect(await getQuotaStatus(u.id)).toMatchObject({ used: 0, remaining: 5 });
  });

  it('shows admins as unlimited', async () => {
    const admin = await makeUser({ email: 'admin@example.com' });
    expect(await getQuotaStatus(admin.id)).toMatchObject({ aiRequestsPerDay: -1, remaining: -1, maxTrips: -1 });
  });
});
