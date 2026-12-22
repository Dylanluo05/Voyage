import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { env } from '../config/env';
import { PLACE_XP } from '../lib/placeRewards';
import { runWeeklyEmails } from '../lib/weeklyEmail';
import { PlaceReward } from '../models/PlaceReward';
import { Trip } from '../models/Trip';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

const ai = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    static APIError = class extends Error {};
    messages = { create: ai.create, stream: vi.fn() };
  },
}));

const DAY = 86_400_000;
const verdict = (text: string) => ({ content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 10 } });
let n = 0;
const photo = () => `https://res.cloudinary.com/dge3aejes/image/upload/v1/visit${++n}.jpg`;
const api = () => supertest(app);
const post = (path: string, body: object, u = user) => api().post(`/api/saved-places${path}`).set(bearer(u)).send(body);
const settings = (body: object, u = user) => api().put('/api/saved-places/settings').set(bearer(u)).send(body);
const dbUser = async (u = user) => (await User.findById(u.id))!;
const list = async (u = user) => (await api().get('/api/saved-places').set(bearer(u))).body;

let user: TestUser;
let other: TestUser;
let ids: string[];

async function save(names: string[], u = user, over: object = {}): Promise<string[]> {
  const places = names.map((name) => ({ name, lat: 38.7, lng: -9.1, googlePlaceId: `gp_${name}`, ...over }));
  return (await post('', { places }, u)).body.places.map((p: { _id: string }) => p._id);
}
const go = async (id: string, u = user) => post(`/${id}/been`, { been: true }, u);

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  ai.create.mockReset().mockResolvedValue(verdict('YES\nLooks right.'));
  user = await signup();
  other = await signup();
  ids = await save(['A', 'B', 'C', 'D']);
});

describe('marking as been', () => {
  it('can be done and undone, only by the owner', async () => {
    expect((await go(ids[0])).body).toMatchObject({ status: 'been', beenAt: expect.any(String) });
    expect((await go(ids[0], other)).status).toBe(404);
    const undone = (await post(`/${ids[0]}/been`, { been: false })).body;
    expect(undone.status).toBe('want');
    expect(undone.beenAt).toBeUndefined();
  });
});

describe('a photo from the visit', () => {
  const xp = async () => (await dbUser()).xp;

  it('pays once, even after undoing, deleting and saving the place again', async () => {
    await go(ids[0]);
    const url = photo();
    const res = await post(`/${ids[0]}/photo`, { photoUrl: url });
    expect(res.body).toMatchObject({ xpEarned: PLACE_XP, place: { photoUrl: url } });
    expect(ai.create.mock.calls[0][0].messages[0].content[0]).toEqual({ type: 'image', source: { type: 'url', url } });
    await api().delete(`/api/saved-places/${ids[0]}`).set(bearer(user));
    const [again] = await save(['A']);
    await go(again);
    expect((await post(`/${again}/photo`, { photoUrl: photo() })).status).toBe(409);
    expect(await xp()).toBe(PLACE_XP);
    expect(ai.create).toHaveBeenCalledTimes(1);
  });

  it('pays once when the same photo is sent several times at once', async () => {
    await go(ids[0]);
    const url = photo();
    await Promise.all(Array.from({ length: 4 }, () => post(`/${ids[0]}/photo`, { photoUrl: url })));
    expect(await xp()).toBe(PLACE_XP);
  });

  it('pays for at most three places a day, even when sent together', async () => {
    await Promise.all(ids.map((id) => go(id)));
    await Promise.all(ids.map((id) => post(`/${id}/photo`, { photoUrl: photo() })));
    expect(await xp()).toBe(3 * PLACE_XP);
    expect(await PlaceReward.countDocuments()).toBe(3);
    const [extra] = await save(['E']);
    await go(extra);
    const calls = ai.create.mock.calls.length;
    expect((await post(`/${extra}/photo`, { photoUrl: photo() })).status).toBe(429);
    expect(ai.create).toHaveBeenCalledTimes(calls);
    await PlaceReward.updateMany({}, { day: '2020-01-01' });
    expect((await post(`/${extra}/photo`, { photoUrl: photo() })).body.xpEarned).toBe(PLACE_XP);
  });

  it('pays nothing for a refused photo or a failed check, and says so', async () => {
    await go(ids[0]);
    ai.create.mockResolvedValueOnce(verdict('NO\nThis is a screenshot.'));
    const refused = await post(`/${ids[0]}/photo`, { photoUrl: photo() });
    expect([refused.status, refused.body.error]).toEqual([400, "That photo didn't pass: This is a screenshot."]);
    ai.create.mockRejectedValueOnce(new Error('down'));
    expect((await post(`/${ids[0]}/photo`, { photoUrl: photo() })).status).toBe(503);
    expect(await xp()).toBe(0);
    expect((await list()).every((p: { photoUrl?: string }) => !p.photoUrl)).toBe(true);
  });

  it('spends no AI on places not visited, not pinned, not theirs, or reused and foreign photos', async () => {
    const used = photo();
    await go(ids[0]);
    await post(`/${ids[0]}/photo`, { photoUrl: used });
    ai.create.mockClear();
    const [idea] = (await post('', { places: [{ name: 'Idea' }] })).body.places;
    await go(idea._id);
    await go(ids[2]);
    expect((await post(`/${ids[1]}/photo`, { photoUrl: photo() })).status).toBe(400);
    expect((await post(`/${idea._id}/photo`, { photoUrl: photo() })).status).toBe(400);
    expect((await post(`/${ids[2]}/photo`, { photoUrl: photo() }, other)).status).toBe(404);
    expect((await post(`/${ids[2]}/photo`, { photoUrl: used })).status).toBe(400);
    expect((await post(`/${ids[2]}/photo`, { photoUrl: 'https://evil.example/x.jpg' })).status).toBe(400);
    expect(ai.create).not.toHaveBeenCalled();
  });

  it('uses the normal AI limit', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.count': 5 });
    await go(ids[0]);
    expect((await post(`/${ids[0]}/photo`, { photoUrl: photo() })).status).toBe(429);
    expect(ai.create).not.toHaveBeenCalled();
  });
});

describe('"did you make it?"', () => {
  async function pastTrip(u = user, placeIds = ids) {
    const trip = await createTrip(u);
    await post('/add-to-trip', { tripId: trip._id, day: 1, placeIds }, u);
    await Trip.updateOne({ _id: trip._id }, { startDate: new Date('2026-01-01'), endDate: new Date('2026-01-02') });
    return trip._id;
  }

  it('marks what they got to, and makes the rest unplanned again', async () => {
    const tripId = await pastTrip();
    const res = await post('/review-trip', { tripId, beenIds: [ids[0], ids[1]] });
    const by = (key: string) => Object.fromEntries(res.body.map((p: Record<string, unknown>) => [p.name, key === 'trips' ? (p.trips as unknown[]).length : p[key]]));
    expect(by('status')).toEqual({ A: 'been', B: 'been', C: 'want', D: 'want' });
    expect(by('trips')).toEqual({ A: 1, B: 1, C: 0, D: 0 });
    expect(res.body[0]).not.toHaveProperty('missedTripIds');
  });

  it('refuses a trip that is not over or not theirs, and never touches other people\'s saves', async () => {
    const tripId = await pastTrip();
    expect((await post('/review-trip', { tripId, beenIds: ids }, other)).status).toBe(404);
    const future = await createTrip(user, { startDate: '2090-01-01', endDate: '2090-01-02' });
    expect((await post('/review-trip', { tripId: future._id, beenIds: [] })).status).toBe(400);
    const [theirs] = await save(['Z'], other);
    await Trip.updateOne({ _id: tripId }, { $push: { items: { day: 1, title: 'Z', savedPlaceId: theirs } } });
    await post('/review-trip', { tripId, beenIds: [theirs] });
    expect((await list(other))[0].status).toBe('want');
  });
});

describe('weekly email', () => {
  const fetchMock = vi.fn();
  const mails = () => fetchMock.mock.calls.map(([, init]) => ({ ...JSON.parse(init.body), key: init.headers['Idempotency-Key'] }));
  const linkIn = (html: string, action: string) => {
    const url = new URL(html.match(new RegExp(`https://voyagetravel.app/email/${action}[^"]+`))![0].replace(/&amp;/g, '&'));
    return `/api/public/email/${action}${url.search}`;
  };
  const run = (over: Partial<Parameters<typeof runWeeklyEmails>[0]> = {}) => runWeeklyEmails({ write: true, pauseMs: 0, ...over });
  const optIn = async (u = user) => {
    await User.updateOne({ _id: u.id }, { emailVerified: true });
    await settings({ weeklyEmail: true }, u);
  };

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true, text: async () => '' });
    vi.stubGlobal('fetch', fetchMock);
    env.resendApiKey = 'key';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    env.resendApiKey = '';
    env.weeklyEmailEnabled = true;
  });

  it('sends nothing until asked, and an unproven address must confirm first', async () => {
    expect((await api().get('/api/saved-places/settings').set(bearer(user))).body).toEqual({ available: true, weeklyEmail: 'unasked', rememberArea: null });
    expect((await run()).due).toBe(0);
    expect((await settings({ weeklyEmail: true })).body.weeklyEmail).toBe('unconfirmed');
    await settings({ weeklyEmail: true }); // a second tap must not send a second confirmation
    expect(mails().map((m) => m.subject)).toEqual(['Confirm your weekly Voyage email']);
    expect((await run()).due).toBe(0);
    expect((await api().post(linkIn(mails()[0].html, 'confirm'))).status).toBe(200);
    expect((await run()).sent).toBe(1);
  });

  it('sends one email a week however often it runs, with working unsubscribe links', async () => {
    await optIn();
    expect(await run()).toMatchObject({ due: 1, sent: 1, failed: 0 });
    expect((await Promise.all([run(), run()])).map((r) => r.sent)).toEqual([0, 0]);
    const [mail] = mails();
    expect(mail.to).toBe(user.email);
    expect(mail.key).toContain(user.id);
    const oneClick = mail.headers['List-Unsubscribe'].slice(1, -1);
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(oneClick).toMatch(/^https:\/\/api\.voyagetravel\.app\/api\/public\/email\/unsubscribe\?/);
    // As a mail app does it: no sign-in, a form body.
    const done = await api().post(oneClick.replace('https://api.voyagetravel.app', '')).type('form').send('List-Unsubscribe=One-Click');
    expect(done.status).toBe(200);
    const next = new Date(Date.now() + 7 * DAY);
    expect((await run({ now: next })).due).toBe(0);
    await optIn();
    expect((await run({ now: next })).sent).toBe(1);
  });

  it('two runs at the same moment send one email', async () => {
    await optIn();
    const results = await Promise.all([run(), run(), run()]);
    expect(results.reduce((sum, r) => sum + r.sent, 0)).toBe(1);
  });

  it('tries again on the next run when sending failed', async () => {
    await optIn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => '' });
    expect(await run()).toMatchObject({ sent: 0, failed: 1 });
    expect(await run()).toMatchObject({ sent: 1 });
  });

  it('a dry run counts, but sends and stores nothing', async () => {
    await optIn();
    expect(await run({ write: false })).toMatchObject({ due: 1, sent: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await dbUser()).weeklyEmail!.lastSentAt).toBeUndefined();
  });

  it('skips people with nothing to go to: all been, planned or unpinned', async () => {
    await optIn(other);
    const [a, b] = await save(['Been', 'Planned'], other);
    await post('', { places: [{ name: 'Idea' }] }, other);
    await go(a, other);
    const trip = await createTrip(other);
    await post('/add-to-trip', { tripId: trip._id, day: 1, placeIds: [b] }, other);
    expect(await run()).toMatchObject({ due: 1, sent: 0, nothingToShow: 1 });
  });

  it('prefers places near a fresh rough area, ignores and deletes a stale one', async () => {
    await save(['Porto one'], user, { lat: 41.15, lng: -8.61 });
    await optIn();
    await settings({ rememberArea: true, area: { lat: 41.1579, lng: -8.6291 } });
    expect((await dbUser()).roughArea).toMatchObject({ lat: 41.2, lng: -8.6 });
    await run();
    expect(mails()[0].html).toContain('Porto one');
    expect(mails()[0].html).not.toContain('>A<');
    expect(await run({ now: new Date(Date.now() + 61 * DAY) })).toMatchObject({ sent: 1, areasExpired: 1 });
    expect(mails()[1].html).not.toContain('Porto one');
    expect((await dbUser()).roughArea).toBeUndefined();
  });

  it('stores an area only with consent, and deletes it when either choice is withdrawn', async () => {
    const area = { lat: 41.1, lng: -8.6 };
    await optIn();
    await settings({ area });
    expect((await dbUser()).roughArea).toBeUndefined();
    await settings({ rememberArea: true, area });
    await settings({ rememberArea: false });
    expect((await dbUser()).roughArea).toBeUndefined();
    await settings({ rememberArea: true, area });
    await settings({ weeklyEmail: false });
    expect((await dbUser()).roughArea).toBeUndefined();
    await optIn();
    await settings({ rememberArea: true, area });
    await run();
    await api().post(linkIn(mails()[0].html, 'unsubscribe'));
    expect((await dbUser()).roughArea).toBeUndefined();
  });

  it('rejects forged, swapped and incomplete links, and changes nothing on GET', async () => {
    await optIn();
    await run();
    const good = linkIn(mails()[0].html, 'unsubscribe');
    for (const bad of [good.replace(user.id, other.id), good.replace('/unsubscribe', '/confirm'), good.slice(0, -1), good.split('&')[0], '/api/public/email/other?u=1&t=2']) {
      expect((await api().post(bad)).status).toBe(400);
    }
    expect((await api().get(good)).status).toBe(404);
    expect((await dbUser()).weeklyEmail!.on).toBe(true);
  });

  it('an old confirm link does not undo an unsubscribe', async () => {
    await settings({ weeklyEmail: true });
    const confirm = linkIn(mails()[0].html, 'confirm');
    await settings({ weeklyEmail: false });
    await api().post(confirm);
    expect((await run()).due).toBe(0);
  });

  it('cannot be turned on before the weekly job exists', async () => {
    env.weeklyEmailEnabled = false;
    expect((await settings({ weeklyEmail: true })).status).toBe(400);
    expect((await settings({ weeklyEmail: false })).status).toBe(200);
  });

  it('escapes place names, and shows the postal address when set', async () => {
    await save(['<script>x</script>'], other);
    await optIn(other);
    env.mailPostalAddress = '1 Test St';
    await run();
    env.mailPostalAddress = '';
    expect(mails()[0].html).not.toContain('<script>');
    expect(mails()[0].html).toContain('1 Test St');
    expect(mails()[0].subject).toBe('Still want to go to <script>x</script>?');
  });
});

it('deletes visit records with the account', async () => {
  await go(ids[0]);
  await post(`/${ids[0]}/photo`, { photoUrl: photo() });
  await api().delete('/api/users/account').set(bearer(user)).send({ password: 'password123' });
  expect(await PlaceReward.countDocuments()).toBe(0);
});
