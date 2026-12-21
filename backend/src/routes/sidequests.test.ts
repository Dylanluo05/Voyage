import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { PublicSidequest } from '../models/PublicSidequest';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { CLOUDINARY_URL, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

const ai = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    static APIError = class extends Error {};
    messages = { create: ai.create, stream: vi.fn() };
  },
}));
const mailer = vi.hoisted(() => ({ review: vi.fn(async (..._a: unknown[]) => undefined) }));
vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: mailer.review,
}));

const verdict = (text: string) => ({ content: [{ type: 'text', text }], usage: { input_tokens: 50, output_tokens: 10 } });
const yes = () => ai.create.mockResolvedValue(verdict('YES\nThe photo shows the activity.'));
const no = () => ai.create.mockResolvedValue(verdict('NO\nI only see a wall.'));
let photoCounter = 0;
const photo = () => `https://res.cloudinary.com/dge3aejes/image/upload/v1/p${++photoCounter}.jpg`;

const api = () => supertest(app);
let admin: TestUser;
let creator: TestUser;
let player: TestUser;
let other: TestUser;

async function newQuest(as: TestUser = creator, over: Record<string, unknown> = {}) {
  const res = await api().post('/api/public-sidequests').set(bearer(as)).send({ title: 'Eat a croissant', cardSuit: 'hearts', ...over });
  if (res.status !== 201) throw new Error(`quest create failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { _id: string; xpReward: number; cardRank: string; [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const complete = (as: TestUser, id: string, body: object = {}) =>
  api().patch(`/api/public-sidequests/${id}/complete`).set(bearer(as)).send({ photoUrl: photo(), ...body });
const xpOf = async (u: TestUser) => (await User.findById(u.id))?.xp;
/** Skips the 60 second per-quest retry cooldown, which is held in process memory. */
const advancePastCooldown = () => vi.setSystemTime(Date.now() + 61_000);

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  ai.create.mockReset();
  mailer.review.mockClear();
  admin = await signup({ email: 'admin@example.com', name: 'Admin' });
  creator = await signup({ name: 'Cara Creator' });
  player = await signup({ name: 'Pat Player' });
  other = await signup({ name: 'Olly Other' });
});

describe('creating quests', () => {
  it('always makes a player\'s quest the lowest rank so it cannot be used to farm XP', async () => {
    const q = await newQuest(creator, { cardRank: 'A' });
    expect(q.cardRank).toBe('J');
    expect(q.official).toBe(false);
    expect(q.createdBy).toMatchObject({ userId: creator.id, userName: 'Cara Creator' });
  });

  it('lets an admin choose the rank, and marks the quest official', async () => {
    const q = await newQuest(admin, { cardRank: 'A', cardSuit: 'spades' });
    expect(q).toMatchObject({ cardRank: 'A', official: true, xpReward: 1500 });
  });

  it.each([
    ['J', 'hearts', 250], ['Q', 'hearts', 500], ['K', 'hearts', 750], ['A', 'hearts', 1000],
    ['J', 'spades', 375], ['J', 'diamonds', 300], ['J', 'clubs', 275], ['A', 'spades', 1500],
  ])('pays %s of %s %i XP', async (rank, suit, xp) => {
    const q = await newQuest(admin, { cardRank: rank, cardSuit: suit });
    expect(q.xpReward).toBe(xp);
  });

  it('limits a person to 5 new quests a day', async () => {
    for (let i = 0; i < 5; i++) await newQuest(creator, { title: `Quest ${i}` });
    const sixth = await api().post('/api/public-sidequests').set(bearer(creator)).send({ title: 'One more', cardSuit: 'hearts' });
    expect(sixth.status).toBe(429);
    expect((await api().post('/api/public-sidequests').set(bearer(other)).send({ title: 'Mine', cardSuit: 'clubs' })).status).toBe(201);
  });

  it('tags interests from the text when the creator picks none, and keeps their choice when they do', async () => {
    const inferred = await newQuest(creator, { title: 'Sunrise hike to the summit' });
    expect(inferred.interests).toContain('outdoors');
    const chosen = await newQuest(creator, { title: 'Sunrise hike', interests: ['music', 'music', 'food'] });
    expect(chosen.interests).toEqual(['music', 'food']);
  });

  it('defaults the location to the first pinned place and stores places', async () => {
    const q = await newQuest(creator, { places: [{ name: 'Golden Gate Bridge', lat: 37.8199, lng: -122.4783, address: 'SF' }] });
    expect(q.location).toBe('Golden Gate Bridge');
    expect(q.places).toHaveLength(1);
  });

  it.each([
    ['an empty title', { title: '  ' }],
    ['an unknown suit', { cardSuit: 'stars' }],
    ['a cover photo from another site', { coverImageUrl: 'https://evil.example/x.jpg' }],
    ['an unknown interest', { interests: ['gambling'] }],
    ['too many places', { places: Array.from({ length: 13 }, (_, i) => ({ name: `P${i}`, lat: 0, lng: 0 })) }],
    ['a place with latitude out of range', { places: [{ name: 'X', lat: 95, lng: 0 }] }],
  ])('rejects %s', async (_l, over) => {
    expect((await api().post('/api/public-sidequests').set(bearer(creator)).send({ title: 'Ok', cardSuit: 'hearts', ...over })).status).toBe(400);
  });

  it('needs a sign-in', async () => {
    expect((await api().post('/api/public-sidequests').send({ title: 'x', cardSuit: 'hearts' })).status).toBe(401);
  });
});

describe('browsing quests', () => {
  it('lists quests without a login, and filters by location or pinned place', async () => {
    await newQuest(creator, { title: 'Tacos', location: 'Austin' });
    await newQuest(creator, { title: 'Bridge', places: [{ name: 'Brooklyn Bridge', lat: 40.7, lng: -74 }] });
    expect((await api().get('/api/public-sidequests')).body).toHaveLength(2);
    expect((await api().get('/api/public-sidequests').query({ location: 'austin' })).body.map((q: { title: string }) => q.title)).toEqual(['Tacos']);
    expect((await api().get('/api/public-sidequests').query({ location: 'brooklyn' })).body.map((q: { title: string }) => q.title)).toEqual(['Bridge']);
    expect((await api().get('/api/public-sidequests').query({ location: '.*' })).body).toHaveLength(0);
  });

  it('lists the quests the signed-in user has claimed', async () => {
    const q = await newQuest();
    await newQuest(creator, { title: 'Unclaimed' });
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(player));
    const res = await api().get('/api/public-sidequests/claimed').set(bearer(player));
    expect(res.body.map((x: { _id: string }) => x._id)).toEqual([q._id]);
  });
});

describe('claiming', () => {
  it('claims once, unclaims, and refuses to unclaim something not claimed', async () => {
    const q = await newQuest();
    expect((await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(player))).body.claims).toHaveLength(1);
    expect((await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(player))).status).toBe(400);
    expect((await api().patch(`/api/public-sidequests/${q._id}/unclaim`).set(bearer(player))).body.claims).toHaveLength(0);
    expect((await api().patch(`/api/public-sidequests/${q._id}/unclaim`).set(bearer(player))).status).toBe(400);
  });

  it('answers 404 for an unknown quest and 400 for a malformed id', async () => {
    expect((await api().patch('/api/public-sidequests/507f1f77bcf86cd799439011/claim').set(bearer(player))).status).toBe(404);
    expect((await api().patch('/api/public-sidequests/not-an-id/claim').set(bearer(player))).status).toBe(400);
  });

  it('keeps a person\'s trip link private to them', async () => {
    const trip = await createTrip(player);
    const q = await newQuest();
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(player));
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(other));
    await api().patch(`/api/public-sidequests/${q._id}/assign-trip`).set(bearer(player)).send({ tripId: trip._id });

    const mine = (await api().get('/api/public-sidequests/claimed').set(bearer(player))).body[0];
    const theirs = (await api().get('/api/public-sidequests').set(bearer(other))).body[0];
    expect(mine.claims.find((c: { userId: string }) => c.userId === player.id).tripId).toBe(trip._id);
    expect(theirs.claims.find((c: { userId: string }) => c.userId === player.id).tripId).toBeUndefined();
  });

  it('lists a trip\'s quests, and unassigns', async () => {
    const trip = await createTrip(player);
    const q = await newQuest();
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(player));
    await api().patch(`/api/public-sidequests/${q._id}/assign-trip`).set(bearer(player)).send({ tripId: trip._id });
    expect((await api().get(`/api/public-sidequests/by-trip/${trip._id}`).set(bearer(player))).body).toHaveLength(1);
    await api().patch(`/api/public-sidequests/${q._id}/unassign-trip`).set(bearer(player));
    expect((await api().get(`/api/public-sidequests/by-trip/${trip._id}`).set(bearer(player))).body).toHaveLength(0);
  });

  it('refuses to assign an unclaimed quest, and answers 400 (not a crash) for a malformed trip id', async () => {
    const q = await newQuest();
    expect((await api().patch(`/api/public-sidequests/${q._id}/assign-trip`).set(bearer(player)).send({ tripId: '507f1f77bcf86cd799439011' })).status).toBe(400);
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(player));
    expect((await api().patch(`/api/public-sidequests/${q._id}/assign-trip`).set(bearer(player)).send({ tripId: 'zzz' })).status).toBe(400);
    expect((await api().get('/api/public-sidequests/by-trip/zzz').set(bearer(player))).status).toBe(400);
  });
});

describe('completing a quest with photo proof', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterAll(() => vi.useRealTimers());

  it('awards the quest\'s XP once when the AI accepts the photo, and records it in history', async () => {
    yes();
    const q = await newQuest(admin, { cardRank: 'K', cardSuit: 'hearts', title: 'Climb a hill' });
    const res = await complete(player, q._id);
    expect(res.status).toBe(200);
    expect(res.body.completions).toHaveLength(1);
    expect(await xpOf(player)).toBe(750);
    const user = await User.findById(player.id);
    expect(user?.sidequestHistory[0]).toMatchObject({ title: 'Climb a hill', cardRank: 'K', xpEarned: 750 });
  });

  it('shows the photo to its owner only unless they made it public', async () => {
    yes();
    const q = await newQuest();
    await complete(player, q._id, { isPublic: false });
    const asOther = (await api().get('/api/public-sidequests').set(bearer(other))).body[0].completions[0];
    const asPlayer = (await api().get('/api/public-sidequests').set(bearer(player))).body[0].completions[0];
    expect(asOther).toMatchObject({ photoUrl: '', userName: 'Someone' });
    expect(asPlayer.photoUrl).toContain('cloudinary');
  });

  it('cannot be completed twice by the same person, so XP is not paid twice', async () => {
    yes();
    const q = await newQuest();
    await complete(player, q._id);
    advancePastCooldown();
    const again = await complete(player, q._id);
    expect(again.status).toBe(400);
    expect(await xpOf(player)).toBe(250);
  });

  it('does not pay twice when two submissions race', async () => {
    yes();
    const q = await newQuest();
    const results = await Promise.all([complete(player, q._id), complete(player, q._id)]);
    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    expect(await xpOf(player)).toBe(250);
  });

  it('makes the creator wait their own quest out, but lets an admin through', async () => {
    yes();
    const own = await newQuest(creator);
    expect((await complete(creator, own._id)).status).toBe(400);
    const official = await newQuest(admin);
    expect((await complete(admin, official._id)).status).toBe(200);
  });

  it('rejects a photo someone already used', async () => {
    yes();
    const q1 = await newQuest(creator, { title: 'One' });
    const q2 = await newQuest(creator, { title: 'Two' });
    const url = photo();
    expect((await complete(player, q1._id, { photoUrl: url })).status).toBe(200);
    const reuse = await complete(other, q2._id, { photoUrl: url });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error).toMatch(/already been used/);
  });

  it('accepts only photos uploaded through Voyage', async () => {
    const q = await newQuest();
    expect((await complete(player, q._id, { photoUrl: 'https://evil.example/x.jpg' })).status).toBe(400);
    expect((await complete(player, q._id, { photoUrl: 'not a url' })).status).toBe(400);
    expect(ai.create).not.toHaveBeenCalled();
  });

  it('sends the quest text and the photo to the model', async () => {
    yes();
    const q = await newQuest(creator, { title: 'Pet a dog', description: 'Any dog' });
    await complete(player, q._id, { photoUrl: CLOUDINARY_URL });
    const content = ai.create.mock.calls[0][0].messages[0].content;
    expect(content[0]).toEqual({ type: 'image', source: { type: 'url', url: CLOUDINARY_URL } });
    expect(content[1].text).toContain('Pet a dog');
    expect(content[1].text).toContain('Any dog');
  });

  it('on a "NO", pays nothing, keeps the photo for human review, and offers the review option', async () => {
    no();
    const q = await newQuest();
    const res = await complete(player, q._id);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ canRequestReview: true });
    expect(res.body.error).toContain('I only see a wall.');
    expect(await xpOf(player)).toBe(0);
    const stored = await PublicSidequest.findById(q._id);
    expect(stored?.completions).toHaveLength(0);
    expect(stored?.reviewRequests[0]).toMatchObject({ status: 'ai_rejected' });
  });

  it('treats a verdict that merely starts with YES, in any case, as acceptance, and anything else as rejection', async () => {
    const q = await newQuest();
    ai.create.mockResolvedValue(verdict('yes - looks great'));
    expect((await complete(player, q._id)).status).toBe(200);
    const q2 = await newQuest(creator, { title: 'Second' });
    ai.create.mockResolvedValue(verdict('Probably not'));
    expect((await complete(other, q2._id)).status).toBe(400);
  });

  it('enforces a 60 second wait between attempts on the same quest', async () => {
    no();
    const q = await newQuest();
    expect((await complete(player, q._id)).status).toBe(400);
    const quick = await complete(player, q._id);
    expect(quick.status).toBe(429);
    expect(quick.body.error).toMatch(/60 seconds/);
    advancePastCooldown();
    expect((await complete(player, q._id)).status).toBe(400); // allowed to try again, and rejected again
  });

  it('counts every attempt against the daily AI quota, accepted or not', async () => {
    no();
    // Quest creation is capped at 5 a day per person, so spread the quests over two creators.
    const quests = [];
    for (let i = 0; i < 5; i++) quests.push(await newQuest(creator, { title: `Q${i}` }));
    for (const q of quests) await complete(player, q._id);
    const q = await newQuest(other, { title: 'Q6' });
    const res = await complete(player, q._id);
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/Daily AI limit/);
  });

  it('returns 500 rather than guessing if the model sends no text', async () => {
    ai.create.mockResolvedValue({ content: [], usage: { input_tokens: 1, output_tokens: 1 } });
    const q = await newQuest();
    expect((await complete(player, q._id)).status).toBe(500);
    expect(await xpOf(player)).toBe(0);
  });

  it('needs a sign-in and a valid quest', async () => {
    const q = await newQuest();
    expect((await api().patch(`/api/public-sidequests/${q._id}/complete`).send({ photoUrl: photo() })).status).toBe(401);
    expect((await complete(player, '507f1f77bcf86cd799439011')).status).toBe(404);
    expect((await complete(player, 'bad-id')).status).toBe(400);
  });
});

describe('human review of rejected photos', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterAll(() => vi.useRealTimers());

  async function rejectedSubmission() {
    no();
    const q = await newQuest(creator);
    await complete(player, q._id);
    return q;
  }
  const requestReview = (as: TestUser, id: string) => api().post(`/api/public-sidequests/${id}/request-review`).set(bearer(as));
  const review = (as: TestUser, id: string, requestId: string, body: object) =>
    api().post(`/api/public-sidequests/${id}/review/${requestId}`).set(bearer(as)).send(body);
  const pendingRequestId = async (id: string) => (await PublicSidequest.findById(id))!.reviewRequests[0]._id!.toString();

  it('lets the player ask for a review, and emails the quest creator', async () => {
    const q = await rejectedSubmission();
    const res = await requestReview(player, q._id);
    expect(res.status).toBe(200);
    expect(res.body.reviewRequests[0].status).toBe('pending');
    await vi.waitFor(() => expect(mailer.review).toHaveBeenCalledWith(creator.email, 'Pat Player', 'Eat a croissant'));
  });

  it('refuses a review request with no rejected photo behind it, or one already pending', async () => {
    const q = await newQuest();
    expect((await requestReview(player, q._id)).status).toBe(400);
    const q2 = await rejectedSubmission();
    await requestReview(player, q2._id);
    expect((await requestReview(player, q2._id)).status).toBe(400);
  });

  it('pays the same XP as the AI path when the creator approves, exactly once', async () => {
    const q = await rejectedSubmission();
    await requestReview(player, q._id);
    const rid = await pendingRequestId(q._id);
    const approved = await review(creator, q._id, rid, { decision: 'approve' });
    expect(approved.status).toBe(200);
    expect(approved.body.completions[0]).toBeDefined();
    expect(await xpOf(player)).toBe(250);
    const again = await review(creator, q._id, rid, { decision: 'approve' });
    expect(again.status).toBe(404);
    expect(await xpOf(player)).toBe(250);
  });

  it('records a rejection with the reviewer\'s note and blocks another review request for that photo', async () => {
    const q = await rejectedSubmission();
    await requestReview(player, q._id);
    const rid = await pendingRequestId(q._id);
    await review(creator, q._id, rid, { decision: 'reject', note: 'Wrong place' });
    expect(await xpOf(player)).toBe(0);
    expect((await PublicSidequest.findById(q._id))?.reviewRequests[0]).toMatchObject({ status: 'rejected', reviewNote: 'Wrong place' });
    expect((await requestReview(player, q._id)).status).toBe(400);
  });

  it('only lets the creator or an admin review, never the submitter, and shows the queue accordingly', async () => {
    const q = await rejectedSubmission();
    await requestReview(player, q._id);
    const rid = await pendingRequestId(q._id);
    expect((await review(other, q._id, rid, { decision: 'approve' })).status).toBe(403);
    expect((await review(player, q._id, rid, { decision: 'approve' })).status).toBe(403);

    expect((await api().get('/api/public-sidequests/review-queue').set(bearer(creator))).body).toHaveLength(1);
    expect((await api().get('/api/public-sidequests/review-queue').set(bearer(admin))).body).toHaveLength(1);
    expect((await api().get('/api/public-sidequests/review-queue').set(bearer(other))).body).toHaveLength(0);
    expect((await review(admin, q._id, rid, { decision: 'approve' })).status).toBe(200);
  });

  it('keeps a pending review photo hidden from other players', async () => {
    const q = await rejectedSubmission();
    await requestReview(player, q._id);
    const seenByOther = (await api().get('/api/public-sidequests').set(bearer(other))).body[0];
    expect(seenByOther.reviewRequests).toEqual([]);
  });

  it('validates the decision', async () => {
    const q = await rejectedSubmission();
    await requestReview(player, q._id);
    expect((await review(creator, q._id, await pendingRequestId(q._id), { decision: 'maybe' })).status).toBe(400);
  });
});

describe('events', () => {
  const makeEvent = (as: TestUser, id: string, body: object) => api().post(`/api/public-sidequests/${id}/event`).set(bearer(as)).send(body);

  it('lets a claimer schedule one event per quest, and others enroll up to the limit', async () => {
    const q = await newQuest();
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(creator));
    expect((await makeEvent(creator, q._id, { date: '2026-12-31T20:00:00Z', maxParticipants: 2 })).status).toBe(201);
    expect((await makeEvent(creator, q._id, { date: '2027-01-01' })).status).toBe(400);

    const enroll = (u: TestUser) => api().patch(`/api/public-sidequests/${q._id}/enroll`).set(bearer(u));
    expect((await enroll(player)).status).toBe(200);
    expect((await enroll(player)).status).toBe(400);
    expect((await enroll(other)).status).toBe(200);
    const full = await signup();
    const blocked = await enroll(full);
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toMatch(/limit/);
  });

  it('enrolling also claims the quest, and leaving the event drops both', async () => {
    const q = await newQuest();
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(creator));
    await makeEvent(creator, q._id, { date: '2026-12-31' });
    const joined = await api().patch(`/api/public-sidequests/${q._id}/enroll`).set(bearer(player));
    expect(joined.body.claims.map((c: { userId: string }) => c.userId)).toContain(player.id);
    const left = await api().patch(`/api/public-sidequests/${q._id}/leave`).set(bearer(player));
    expect(left.body.event.enrollments).toHaveLength(0);
    expect(left.body.claims.map((c: { userId: string }) => c.userId)).not.toContain(player.id);
    expect((await api().patch(`/api/public-sidequests/${q._id}/leave`).set(bearer(player))).status).toBe(400);
  });

  it('needs a claim before scheduling, and a quest with an event before enrolling', async () => {
    const q = await newQuest();
    expect((await makeEvent(player, q._id, { date: '2026-12-31' })).status).toBe(403);
    expect((await api().patch(`/api/public-sidequests/${q._id}/enroll`).set(bearer(player))).status).toBe(400);
  });

  it('rejects an event date that is not a date, instead of failing with a server error', async () => {
    const q = await newQuest();
    await api().patch(`/api/public-sidequests/${q._id}/claim`).set(bearer(creator));
    expect((await makeEvent(creator, q._id, { date: 'next tuesday-ish' })).status).toBe(400);
    expect((await PublicSidequest.findById(q._id))?.event).toBeFalsy();
  });
});

describe('editing a quest', () => {
  it('lets only the creator or an admin change cover, places and interests', async () => {
    const q = await newQuest();
    const patch = (as: TestUser, what: string, body: object) => api().patch(`/api/public-sidequests/${q._id}/${what}`).set(bearer(as)).send(body);

    expect((await patch(other, 'cover', { coverImageUrl: CLOUDINARY_URL })).status).toBe(403);
    expect((await patch(creator, 'cover', { coverImageUrl: CLOUDINARY_URL })).body.coverImageUrl).toBe(CLOUDINARY_URL);
    expect((await patch(admin, 'cover', { coverImageUrl: null })).body.coverImageUrl).toBeUndefined();

    expect((await patch(other, 'places', { places: [] })).status).toBe(403);
    expect((await patch(creator, 'places', { places: [{ name: 'Spot', lat: 1, lng: 2 }] })).body.places).toHaveLength(1);

    expect((await patch(other, 'interests', { interests: ['food'] })).status).toBe(403);
    expect((await patch(creator, 'interests', { interests: ['food', 'food', 'music'] })).body.interests).toEqual(['food', 'music']);
    expect((await patch(creator, 'interests', { interests: [] })).status).toBe(400);
  });
});

describe('comments', () => {
  it('lets anyone signed in comment, and only the author delete their own', async () => {
    const q = await newQuest();
    const added = await api().post(`/api/public-sidequests/${q._id}/comments`).set(bearer(player)).send({ text: 'Fun!' });
    expect(added.status).toBe(201);
    const cid = added.body.comments[0]._id;
    expect(added.body.comments[0]).toMatchObject({ text: 'Fun!', userName: 'Pat Player' });

    expect((await api().delete(`/api/public-sidequests/${q._id}/comments/${cid}`).set(bearer(other))).status).toBe(403);
    expect((await api().delete(`/api/public-sidequests/${q._id}/comments/${cid}`).set(bearer(player))).body.comments).toHaveLength(0);
    expect((await api().delete(`/api/public-sidequests/${q._id}/comments/${cid}`).set(bearer(player))).status).toBe(404);
  });

  it.each([[''], ['x'.repeat(501)]])('rejects a comment of the wrong length (%#)', async (text) => {
    const q = await newQuest();
    expect((await api().post(`/api/public-sidequests/${q._id}/comments`).set(bearer(player)).send({ text })).status).toBe(400);
  });
});

describe('leaderboard', () => {
  it('ranks by XP, highest first, exposing only name and XP', async () => {
    await User.updateOne({ _id: player.id }, { xp: 900 });
    await User.updateOne({ _id: other.id }, { xp: 1200 });
    const res = await api().get('/api/public-sidequests/leaderboard');
    expect(res.status).toBe(200);
    expect(res.body.slice(0, 3).map((u: { name: string }) => u.name)).toEqual(['Olly Other', 'Pat Player', expect.any(String)]);
    expect(Object.keys(res.body[0]).sort()).toEqual(['_id', 'name', 'xp']);
  });

  it('shows at most 50 people', async () => {
    await User.insertMany(Array.from({ length: 60 }, (_, i) => ({ email: `bulk${i}@example.com`, name: `Bulk ${i}`, xp: i })));
    expect((await api().get('/api/public-sidequests/leaderboard')).body).toHaveLength(50);
  });
});
