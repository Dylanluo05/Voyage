import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { TIER_CONFIG } from '../lib/aiQuota';
import { MAX_SAVED_PLACES } from '../lib/savedPlaces';
import { copyWishlist } from '../lib/wishlistMigration';
import { AiCostLog } from '../models/AiCostLog';
import { SavedPlace } from '../models/SavedPlace';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, signup, type TestUser } from '../test/helpers';

const ai = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    static APIError = class extends Error {};
    messages = { create: ai.create, stream: vi.fn() };
  },
}));

const LINK = 'https://www.instagram.com/p/CabcDEF123/';
const OTHER_LINK = 'https://www.tiktok.com/@ann/video/6718335390845095173';
const fuglen = { name: 'Fuglen', address: 'Shibuya, Tokyo', lat: 35.66, lng: 139.69, googlePlaceId: 'gp_fuglen' };
const reply = (text: string) => ({ content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 10 } });
const page = (caption: string) => new Response(`<meta property="og:description" content="5 likes - ann on June 1, 2026: &quot;${caption}&quot;." />`);

const api = () => supertest(app);
const save = (u: TestUser, body: object) => api().post('/api/saved-places').set(bearer(u)).send(body);
const extract = (body: object) => api().post('/api/saved-places/extract').set(bearer(user)).send(body);
const list = async (u: TestUser) => (await api().get('/api/saved-places').set(bearer(u))).body;
const reads = async () => (await User.findById(user.id))?.linkReads?.count ?? 0;
let user: TestUser;

beforeAll(async () => {
  await connectTestDb();
  await SavedPlace.init();
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  ai.create.mockReset().mockResolvedValue(reply('[{"name":"Fuglen","city":"Tokyo"}]'));
  user = await signup({ password: 'password123' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  env.linkReadingEnabled = true;
});

describe('saving places', () => {
  it('saves several places from one post, linked to it, newest first', async () => {
    const res = await save(user, { link: `${LINK}?igsh=1`, places: [fuglen, { name: 'Onibus', googlePlaceId: 'gp_onibus' }] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ added: 2, alreadySaved: 0 });
    const saved = await list(user);
    expect(saved.map((p: { name: string }) => p.name)).toEqual(['Onibus', 'Fuglen']);
    expect(saved[1]).toMatchObject({ ...fuglen, status: 'want', sources: [{ platform: 'instagram', url: LINK, postId: 'CabcDEF123' }] });
    expect(saved[1]).not.toHaveProperty('dedupeKey');
    expect(saved[1]).not.toHaveProperty('userId');
  });

  it('saves by hand with no link, and an idea with no pin', async () => {
    expect((await save(user, { places: [{ name: 'Somewhere in Lisbon' }] })).status).toBe(201);
    expect((await list(user))[0].sources).toEqual([]);
  });

  it('keeps one save per place: the same post changes nothing, another post is added to it', async () => {
    await save(user, { link: LINK, places: [fuglen] });
    expect((await save(user, { link: LINK, places: [fuglen] })).body).toMatchObject({ added: 0, alreadySaved: 1 });
    await save(user, { link: OTHER_LINK, places: [fuglen] });
    const saved = await list(user);
    expect(saved).toHaveLength(1);
    expect(saved[0].sources.map((s: { url: string }) => s.url)).toEqual([LINK, OTHER_LINK]);
  });

  it('does not duplicate when the same save arrives several times at once', async () => {
    const all = await Promise.all(Array.from({ length: 6 }, () => save(user, { link: LINK, places: [fuglen] })));
    expect(all.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(await SavedPlace.countDocuments()).toBe(1);
  });

  it('keeps unpinned ideas from different posts apart', async () => {
    await save(user, { link: LINK, places: [{ name: 'Idea' }] });
    await save(user, { link: OTHER_LINK, places: [{ name: 'Idea' }] });
    expect(await list(user)).toHaveLength(2);
  });

  it.each([
    ['no places', { places: [] }],
    ['more than 20 places', { places: Array.from({ length: 21 }, (_, i) => ({ name: `P${i}` })) }],
    ['a blank name', { places: [{ name: ' ' }] }],
    ['half a pin', { places: [{ name: 'A', lat: 10 }] }],
    ['coordinates off the map', { places: [{ name: 'A', lat: 91, lng: 0 }] }],
    ['a link to another site', { link: 'https://evil.example/x', places: [{ name: 'A' }] }],
  ])('rejects %s', async (_l, body) => {
    expect((await save(user, body)).status).toBe(400);
    expect(await SavedPlace.countDocuments()).toBe(0);
  });

  it('stops at the per-user limit', async () => {
    const userId = new Types.ObjectId(user.id);
    await SavedPlace.insertMany(Array.from({ length: MAX_SAVED_PLACES }, (_, i) => ({ userId, name: `P${i}`, dedupeKey: `k${i}` })));
    expect((await save(user, { places: [fuglen] })).status).toBe(400);
  });
});

describe('editing and privacy', () => {
  const url = (id: string) => `/api/saved-places/${id}`;

  it('edits the note, clears it, and pins an idea to a real place', async () => {
    const id = (await save(user, { link: LINK, places: [{ name: 'Coffee place', address: 'old' }] })).body.places[0]._id;
    expect((await api().patch(url(id)).set(bearer(user)).send({ note: 'Go early' })).body.note).toBe('Go early');
    expect((await api().patch(url(id)).set(bearer(user)).send({ note: '' })).body.note).toBeUndefined();
    const { address: _a, ...noAddress } = fuglen;
    const pinned = await api().patch(url(id)).set(bearer(user)).send({ place: noAddress });
    expect(pinned.body).toMatchObject(noAddress);
    expect(pinned.body.address).toBeUndefined();
    expect((await save(user, { places: [fuglen] })).body.alreadySaved).toBe(1);
  });

  it('refuses to pin an idea to a place that is already saved', async () => {
    await save(user, { places: [fuglen] });
    const id = (await save(user, { places: [{ name: 'Idea' }] })).body.places[0]._id;
    expect((await api().patch(url(id)).set(bearer(user)).send({ place: fuglen })).status).toBe(409);
  });

  it('keeps each person\'s saves private: others see, edit and delete nothing', async () => {
    const other = await signup();
    const id = (await save(user, { places: [fuglen] })).body.places[0]._id;
    expect(await list(other)).toEqual([]);
    expect((await api().patch(url(id)).set(bearer(other)).send({ note: 'hi' })).status).toBe(404);
    expect((await api().delete(url(id)).set(bearer(other))).status).toBe(404);
    expect((await save(other, { places: [fuglen] })).body.added).toBe(1);
    expect((await api().delete(url(id)).set(bearer(user))).status).toBe(204);
    expect(await list(user)).toEqual([]);
    expect(await list(other)).toHaveLength(1);
  });

  it('needs a sign-in', async () => {
    expect((await api().get('/api/saved-places')).status).toBe(401);
    expect((await api().post('/api/saved-places/extract').send({ link: LINK })).status).toBe(401);
  });

  it('deletes saves with the account', async () => {
    const other = await signup();
    await save(user, { places: [fuglen] });
    await save(other, { places: [fuglen] });
    await api().delete('/api/users/account').set(bearer(user)).send({ password: 'password123' });
    expect((await SavedPlace.find()).map((p) => p.userId.toString())).toEqual([other.id]);
  });
});

describe('POST /api/saved-places/extract', () => {
  it('suggests places from the caption and saves nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => page('Coffee at Fuglen')));
    const res = await extract({ link: LINK });
    expect(res.body).toEqual({ source: { platform: 'instagram', url: LINK, postId: 'CabcDEF123' }, places: [{ name: 'Fuglen', city: 'Tokyo' }] });
    expect(ai.create.mock.calls[0][0].messages[0].content).toContain('Coffee at Fuglen');
    expect(ai.create.mock.calls[0][0]).not.toHaveProperty('tools');
    expect(await SavedPlace.countDocuments()).toBe(0);
    expect(await reads()).toBe(1);
    expect(await AiCostLog.countDocuments({ feature: 'places' })).toBe(1);
  });

  it('never touches the AI allowance used by trip chat', async () => {
    await extract({ caption: 'Coffee at Fuglen' });
    expect((await User.findById(user.id))?.aiUsage.count).toBe(0);
  });

  it('costs nothing when the post cannot be read, and hands the link back', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('blocked', { status: 403 })));
    expect((await extract({ link: LINK })).body).toMatchObject({ source: { url: LINK }, places: [], reason: 'unreadable' });
    expect(ai.create).not.toHaveBeenCalled();
    expect(await reads()).toBe(0);
  });

  it('uses a pasted caption instead of visiting the page', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await extract({ link: LINK, caption: 'Fuglen!' })).body.places).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('visits nothing when link reading is switched off', async () => {
    env.linkReadingEnabled = false;
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await extract({ link: LINK })).body.reason).toBe('unreadable');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says so when no place is named, or the AI is down, without failing', async () => {
    ai.create.mockResolvedValueOnce(reply('[]'));
    expect((await extract({ caption: 'nice day' })).body).toMatchObject({ places: [], reason: 'no_places' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ai.create.mockRejectedValueOnce(new Error('overloaded'));
    const res = await extract({ caption: 'nice day' });
    expect(res.status).toBe(200);
    expect(res.body.reason).toBe('ai_unavailable');
  });

  it('enforces the daily limit even for simultaneous requests, and resets the next day', async () => {
    const limit = TIER_CONFIG.free.linkReadsPerDay;
    const all = await Promise.all(Array.from({ length: limit + 4 }, () => extract({ caption: 'Fuglen' })));
    expect(all.filter((r) => r.body.reason === 'limit')).toHaveLength(4);
    expect(ai.create).toHaveBeenCalledTimes(limit);
    await User.updateOne({ _id: user.id }, { 'linkReads.resetAt': new Date(Date.now() - 1000) });
    expect((await extract({ caption: 'Fuglen' })).body.places).toHaveLength(1);
    expect(await reads()).toBe(1);
  });

  it.each([
    ['nothing', {}],
    ['an unsupported link', { link: 'https://youtube.com/watch?v=1' }],
    ['a huge caption', { caption: 'x'.repeat(4001) }],
  ])('rejects %s', async (_l, body) => {
    expect((await extract(body)).status).toBe(400);
    expect(await reads()).toBe(0);
  });
});

describe('moving the old wishlist into Saved', () => {
  it('counts on a dry run, copies once, and leaves the wishlist alone', async () => {
    await User.updateOne({ _id: user.id }, { wishlist: ['Tokyo', ' tokyo ', 'Lima'] });
    const run = async (write: boolean) => copyWishlist(await User.find({ _id: user.id }), write);
    expect(await run(false)).toEqual({ users: 1, entries: 2, added: 2 });
    expect(await SavedPlace.countDocuments()).toBe(0);
    expect((await run(true)).added).toBe(2);
    expect((await run(true)).added).toBe(0);
    expect(await list(user)).toHaveLength(2);
    expect((await User.findById(user.id))?.wishlist).toHaveLength(3);
  });
});
