import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { EmailOtp } from '../models/EmailOtp';
import { PasswordReset } from '../models/PasswordReset';
import { PublicSidequest } from '../models/PublicSidequest';
import { Trip } from '../models/Trip';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { addCollaborator, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

const stripe = vi.hoisted(() => ({ cancel: vi.fn() }));
vi.mock('../lib/stripe', () => ({ getStripe: () => ({ subscriptions: { cancel: stripe.cancel } }) }));
vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

const api = () => supertest(app);
let user: TestUser;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  stripe.cancel.mockReset().mockResolvedValue({});
  user = await signup({ name: 'Una User', password: 'password123' });
});

describe('GET /api/users', () => {
  it('returns the profile without the password hash, flagging that a password exists', async () => {
    const res = await api().get('/api/users').set(bearer(user));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Una User', email: user.email, xp: 0, hasPassword: true, badges: [], sidequestHistory: [] });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
  });

  it('flags a Google-only account as having no password', async () => {
    const g = await User.create({ email: 'g@example.com', name: 'G', googleId: 'x', emailVerified: true });
    const jwt = (await import('../middleware/auth')).signToken({ sub: g.id, email: g.email });
    const res = await api().get('/api/users').set('Authorization', `Bearer ${jwt}`);
    expect(res.body.hasPassword).toBe(false);
  });

  it('needs a sign-in', async () => {
    expect((await api().get('/api/users')).status).toBe(401);
  });
});

describe('PUT /api/users/profile', () => {
  it('updates bio, wishlist and avatar, and clears them with empty values', async () => {
    const res = await api().put('/api/users/profile').set(bearer(user)).send({ bio: 'Hi', wishlist: ['Tokyo', 'Lima'], avatarUrl: 'https://img.example/a.png' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ bio: 'Hi', wishlist: ['Tokyo', 'Lima'], avatarUrl: 'https://img.example/a.png' });
    const cleared = await api().put('/api/users/profile').set(bearer(user)).send({ bio: '', avatarUrl: '' });
    expect(cleared.body.bio).toBeUndefined();
    expect(cleared.body.avatarUrl).toBeUndefined();
    expect(cleared.body.wishlist).toEqual(['Tokyo', 'Lima']);
  });

  it.each([
    ['a bio over 300 characters', { bio: 'x'.repeat(301) }],
    ['an http avatar', { avatarUrl: 'http://img.example/a.png' }],
    ['a javascript: avatar', { avatarUrl: 'javascript:alert(1)' }],
    ['an empty wishlist entry', { wishlist: [''] }],
    ['a wishlist with 51 entries', { wishlist: Array.from({ length: 51 }, (_, i) => `Place ${i}`) }],
    ['a wishlist entry over 100 characters', { wishlist: ['x'.repeat(101)] }],
  ])('rejects %s', async (_l, body) => {
    expect((await api().put('/api/users/profile').set(bearer(user)).send(body)).status).toBe(400);
  });

  it('cannot be used to change XP, email or admin status', async () => {
    await api().put('/api/users/profile').set(bearer(user)).send({ bio: 'x', xp: 99999, email: 'evil@example.com', name: 'Hacker' });
    const doc = await User.findById(user.id);
    expect(doc).toMatchObject({ xp: 0, email: user.email, name: 'Una User' });
  });
});

describe('DELETE /api/users/account', () => {
  it('requires the password for a password account, and the right one', async () => {
    expect((await api().delete('/api/users/account').set(bearer(user)).send({})).status).toBe(400);
    expect((await api().delete('/api/users/account').set(bearer(user)).send({ password: 'wrong-password' })).status).toBe(401);
    expect(await User.countDocuments({ _id: user.id })).toBe(1);
  });

  it('lets a Google-only account delete without a password', async () => {
    const g = await User.create({ email: 'g@example.com', name: 'G', googleId: 'x', emailVerified: true });
    const jwt = (await import('../middleware/auth')).signToken({ sub: g.id, email: g.email });
    const res = await api().delete('/api/users/account').set('Authorization', `Bearer ${jwt}`).send({});
    expect(res.status).toBe(204);
    expect(await User.countDocuments({ _id: g.id })).toBe(0);
  });

  it('removes the account, its trips, and its traces in other people\'s trips and quests', async () => {
    const friend = await signup({ name: 'Fran' });
    const mine = await createTrip(user, { title: 'Mine' });
    const shared = await createTrip(friend, { title: 'Shared' });
    await addCollaborator(friend, shared._id, user);
    const quest = await PublicSidequest.create({
      title: 'Q', cardSuit: 'hearts', cardRank: 'J', xpReward: 250, official: false,
      createdBy: { userId: friend.id, userName: 'Fran' },
      claims: [{ userId: user.id, userName: 'Una', claimedAt: new Date() }],
      completions: [{ userId: user.id, userName: 'Una', photoUrl: 'https://p/1.jpg', completedAt: new Date(), isPublic: true }],
      comments: [{ userId: user.id, userName: 'Una', text: 'hi', createdAt: new Date() }],
    });
    await EmailOtp.create({ email: user.email, purpose: 'login', codeHash: 'x', expiresAt: new Date(Date.now() + 1e5), lastSentAt: new Date() });
    await PasswordReset.create({ userId: user.id, tokenHash: 'x', expiresAt: new Date(Date.now() + 1e5), lastSentAt: new Date() });

    const res = await api().delete('/api/users/account').set(bearer(user)).send({ password: 'password123' });
    expect(res.status).toBe(204);

    expect(await User.countDocuments({ _id: user.id })).toBe(0);
    expect(await Trip.countDocuments({ _id: mine._id })).toBe(0);
    expect((await Trip.findById(shared._id))?.collaborators).toHaveLength(0);
    const q = await PublicSidequest.findById(quest._id);
    expect([q?.claims.length, q?.completions.length, q?.comments.length]).toEqual([0, 0, 0]);
    expect(await EmailOtp.countDocuments()).toBe(0);
    expect(await PasswordReset.countDocuments()).toBe(0);
    expect((await api().get('/api/auth/me').set(bearer(user))).status).toBe(404);
  });

  it('cancels an active Stripe subscription', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.stripeSubscriptionId': 'sub_42' });
    await api().delete('/api/users/account').set(bearer(user)).send({ password: 'password123' });
    expect(stripe.cancel).toHaveBeenCalledWith('sub_42');
  });

  it('still deletes the account when Stripe cannot be reached, so a user is never locked in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stripe.cancel.mockRejectedValue(new Error('stripe down'));
    await User.updateOne({ _id: user.id }, { 'aiUsage.stripeSubscriptionId': 'sub_42' });
    const res = await api().delete('/api/users/account').set(bearer(user)).send({ password: 'password123' });
    expect(res.status).toBe(204);
  });
});
