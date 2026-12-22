import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import type { Response } from 'express';
import { Types } from 'mongoose';
import { MAX_OPEN_OUTINGS } from '../lib/aiQuota';
import { addTripClient, removeTripClient } from '../lib/tripEvents';
import { AiCostLog } from '../models/AiCostLog';
import { SavedPlace } from '../models/SavedPlace';
import { Trip } from '../models/Trip';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { addCollaborator, addItem, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

const ai = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    static APIError = class extends Error {};
    messages = { create: ai.create, stream: vi.fn() };
  },
}));

const LINK = 'https://www.instagram.com/p/CabcDEF123/';
const reply = (list: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(list) }], usage: { input_tokens: 10, output_tokens: 10 } });
const api = () => supertest(app);
const post = (u: TestUser, path: string, body: object) => api().post(`/api/saved-places${path}`).set(bearer(u)).send(body);
const list = async (u: TestUser) => (await api().get('/api/saved-places').set(bearer(u))).body;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const used = async () => (await User.findById(user.id))!.aiUsage?.count ?? 0;

let user: TestUser;
let other: TestUser;
let ids: string[];

async function save(u: TestUser, names: string[]): Promise<string[]> {
  const places = names.map((name, i) => ({ name, address: `${name} street`, lat: 38.7 + i / 100, lng: -9.1, googlePlaceId: `gp_${name}` }));
  return (await post(u, '', { link: LINK, places })).body.places.map((p: { _id: string }) => p._id);
}
const plan = (over: object = {}) => ({
  title: 'Lisbon day', destination: 'Lisbon', startDate: day(3), endDate: day(3), items: [{ placeId: ids[0], day: 1 }], ...over,
});

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  ai.create.mockReset();
  user = await signup();
  other = await signup();
  ids = await save(user, ['A', 'B', 'C']);
});

describe('drafting a plan', () => {
  it('returns the AI arrangement, counts one AI request, and creates nothing', async () => {
    ai.create.mockResolvedValue(reply([{ place: 2, day: 1, startTime: '09:00' }, { place: 1, day: 2 }, { place: 3, day: 2 }]));
    const res = await post(user, '/plan-draft', { placeIds: ids, days: 2 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [{ placeId: ids[1], day: 1, startTime: '09:00' }, { placeId: ids[0], day: 2 }, { placeId: ids[2], day: 2 }] });
    expect(await used()).toBe(1);
    expect(await Trip.countDocuments()).toBe(0);
    expect((await AiCostLog.findOne())!.feature).toBe('plan');
    expect(ai.create.mock.calls[0][0].tools).toBeUndefined();
  });

  it('still drafts, without AI, when the daily limit is used up', async () => {
    await User.updateOne({ _id: user.id }, { aiUsage: { plan: 'free', count: 5, resetAt: new Date(Date.now() + 3_600_000) } });
    const res = await post(user, '/plan-draft', { placeIds: ids, days: 1 });
    expect(res.status).toBe(200);
    expect(res.body.reason).toBe('limit');
    expect(res.body.items).toHaveLength(3);
    expect(ai.create).not.toHaveBeenCalled();
  });

  it.each([['fails', () => ai.create.mockRejectedValue(new Error('down'))], ['answers nonsense', () => ai.create.mockResolvedValue(reply('hm'))]])(
    'falls back to a simple plan when the AI %s',
    async (_name, arrange) => {
      arrange();
      const res = await post(user, '/plan-draft', { placeIds: ids, days: 3 });
      expect(res.body).toMatchObject({ reason: 'ai_unavailable' });
      expect(res.body.items.map((i: { day: number }) => i.day)).toEqual([1, 2, 3]);
    },
  );

  it('spends nothing on a single place, bad input, or places that are not the user\'s', async () => {
    const [theirs] = await save(other, ['Secret']);
    expect((await post(user, '/plan-draft', { placeIds: [ids[0]], days: 1 })).body).toEqual({ items: [{ placeId: ids[0], day: 1 }] });
    expect((await post(user, '/plan-draft', { placeIds: [ids[0], theirs], days: 1 })).status).toBe(404);
    expect((await post(user, '/plan-draft', { placeIds: [ids[0], ids[0]], days: 1 })).status).toBe(400);
    expect((await post(user, '/plan-draft', { placeIds: ids, days: 31 })).status).toBe(400);
    expect((await post(user, '/plan-draft', { placeIds: ['nope'], days: 1 })).status).toBe(400);
    expect(ai.create).not.toHaveBeenCalled();
    expect(await used()).toBe(0);
  });
});

describe('creating the reviewed plan', () => {
  it('makes a one-day plan an outing, with the post linked but the private note left out', async () => {
    await api().patch(`/api/saved-places/${ids[0]}`).set(bearer(user)).send({ note: 'surprise for Sam' });
    const res = await post(user, '/plan', plan({ items: [{ placeId: ids[1], day: 1, startTime: '09:00', category: 'food' }, { placeId: ids[0], day: 1 }] }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'Lisbon day', isOuting: true });
    const trip = (await api().get(`/api/trips/${res.body._id}`).set(bearer(user))).body;
    expect(trip).toMatchObject({ isOuting: true, destination: 'Lisbon', destinationLat: 38.71 });
    expect(trip.items).toMatchObject([
      { title: 'B', day: 1, position: 0, startTime: '09:00', category: 'food', location: { name: 'B', lat: 38.71 }, source: { platform: 'instagram', url: LINK } },
      { title: 'A', day: 1, position: 1 },
    ]);
    expect(JSON.stringify(trip)).not.toContain('surprise');
  });

  it('makes a longer plan a normal trip, numbered per day', async () => {
    const res = await post(user, '/plan', plan({ endDate: day(4), items: ids.map((placeId, i) => ({ placeId, day: i === 2 ? 1 : 2 })) }));
    expect(res.body.isOuting).toBe(false);
    const trip = await Trip.findById(res.body._id);
    expect(trip!.items.map((i) => [i.title, i.day, i.position])).toEqual([['A', 2, 0], ['B', 2, 1], ['C', 1, 0]]);
  });

  it('does not count outings as trips, but still limits trips', async () => {
    for (let i = 0; i < 4; i += 1) expect((await post(user, '/plan', plan())).status).toBe(201);
    for (let i = 0; i < 3; i += 1) await createTrip(user);
    expect((await post(user, '/plan', plan({ endDate: day(5) }))).status).toBe(403);
    expect((await post(user, '/plan', plan())).status).toBe(201);
  });

  it('caps upcoming outings; past ones do not count', async () => {
    const outing = (offset: number) => ({ owner: user.id, title: 'x', destination: 'x', startDate: new Date(day(offset)), endDate: new Date(day(offset)), isOuting: true });
    await Trip.insertMany([outing(-1), ...Array.from({ length: MAX_OPEN_OUTINGS - 1 }, () => outing(0))]);
    expect((await post(user, '/plan', plan())).status).toBe(201);
    const refused = await post(user, '/plan', plan());
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain('outings');
  });

  it.each([
    ['ends before it starts', { endDate: day(1) }],
    ['is too long', { endDate: day(40) }],
    ['has a made-up date', { startDate: '2027-02-31', endDate: '2027-02-31' }],
    ['has a place outside its days', { items: [{ placeId: new Types.ObjectId().toString(), day: 2 }] }],
    ['has no places', { items: [] }],
  ])('refuses a plan that %s', async (_name, over) => {
    expect((await post(user, '/plan', plan(over))).status).toBe(400);
    expect(await Trip.countDocuments()).toBe(0);
  });

  it('refuses someone else\'s place, and a client claiming a long trip is an outing', async () => {
    const [theirs] = await save(other, ['Secret']);
    expect((await post(user, '/plan', plan({ items: [{ placeId: theirs, day: 1 }] }))).status).toBe(404);
    const sneaky = await createTrip(user, { isOuting: true });
    expect(sneaky.isOuting).toBe(false);
    const res = await post(user, '/plan', plan({ endDate: day(5), isOuting: true }));
    expect(res.body.isOuting).toBe(false);
  });
});

describe('an outing that grows', () => {
  const stretch = (id: string, over: object) => api().put(`/api/trips/${id}`).set(bearer(user)).send(over);

  it('becomes a trip when there is room, and stays an outing when only moved or renamed', async () => {
    const { _id } = (await post(user, '/plan', plan())).body;
    expect((await stretch(_id, { title: 'New', startDate: day(5), endDate: day(5) })).body.isOuting).toBe(true);
    expect((await stretch(_id, { endDate: day(6) })).body.isOuting).toBe(false);
  });

  it('cannot be used to get around the trip limit', async () => {
    const { _id } = (await post(user, '/plan', plan())).body;
    for (let i = 0; i < 3; i += 1) await createTrip(user);
    expect((await stretch(_id, { endDate: day(9) })).status).toBe(403);
    const trip = await Trip.findById(_id);
    expect(trip!.isOuting).toBe(true);
    expect(trip!.endDate.toISOString()).toContain(day(3));
  });
});

describe('adding to an existing trip', () => {
  it('puts places after what is already on that day, skips repeats, and tells the trip\'s members', async () => {
    const trip = await createTrip(other);
    await addCollaborator(other, trip._id, user);
    await addItem(other, trip._id, { day: 2 });
    const member = { write: vi.fn() };
    addTripClient(trip._id, member as unknown as Response);
    const res = await post(user, '/add-to-trip', { tripId: trip._id, day: 2, placeIds: [ids[0], ids[1]] });
    expect(res.body).toMatchObject({ title: 'Paris Getaway', added: 2, alreadyThere: 0 });
    expect(member.write).toHaveBeenCalledTimes(1);
    removeTripClient(trip._id, member as unknown as Response);
    expect((await post(user, '/add-to-trip', { tripId: trip._id, day: 1, placeIds: [ids[0], ids[2]] })).body).toMatchObject({ added: 1, alreadyThere: 1 });
    expect((await Trip.findById(trip._id))!.items.map((i) => [i.title, i.day, i.position])).toEqual([['Eiffel Tower', 2, 0], ['A', 2, 1], ['B', 2, 2], ['C', 1, 0]]);
  });

  it('refuses a stranger\'s trip, a stranger\'s place, and a day outside the trip', async () => {
    const mine = await createTrip(user);
    const theirs = await createTrip(other);
    const [secret] = await save(other, ['Secret']);
    expect((await post(user, '/add-to-trip', { tripId: theirs._id, day: 1, placeIds: [ids[0]] })).status).toBe(404);
    expect((await post(user, '/add-to-trip', { tripId: mine._id, day: 1, placeIds: [secret] })).status).toBe(404);
    expect((await post(user, '/add-to-trip', { tripId: mine._id, day: 6, placeIds: [ids[0]] })).status).toBe(400);
    expect((await Trip.findById(theirs._id))!.items).toHaveLength(0);
    expect((await Trip.findById(mine._id))!.items).toHaveLength(0);
  });
});

describe('what is planned, and who sees it', () => {
  it('shows the trip on the saved place until the trip goes away', async () => {
    const { _id } = (await post(user, '/plan', plan())).body;
    const planned = async () => (await list(user)).map((p: { name: string; trips: { title: string }[] }) => [p.name, p.trips.map((t) => t.title)]);
    expect(await planned()).toEqual([['C', []], ['B', []], ['A', ['Lisbon day']]]);
    // Saving the same place again must not make it look unplanned.
    const again = await post(user, '', { link: LINK, places: [{ name: 'A', googlePlaceId: 'gp_A' }] });
    expect(again.body.places[0].trips).toMatchObject([{ _id, title: 'Lisbon day' }]);
    await api().delete(`/api/trips/${_id}`).set(bearer(user));
    expect((await planned())[2]).toEqual(['A', []]);
    expect(await SavedPlace.countDocuments()).toBe(3);
  });

  it('stops showing a trip the user was removed from', async () => {
    const trip = await createTrip(other);
    await addCollaborator(other, trip._id, user);
    await post(user, '/add-to-trip', { tripId: trip._id, day: 1, placeIds: [ids[0]] });
    await api().delete(`/api/trips/${trip._id}/collaborators/${user.id}`).set(bearer(other));
    expect((await list(user)).every((p: { trips: unknown[] }) => p.trips.length === 0)).toBe(true);
  });

  it('keeps the post and the saved-place id off the share page and Discover', async () => {
    const { _id } = (await post(user, '/plan', plan())).body;
    const { shareToken } = (await Trip.findById(_id))!;
    await api().patch(`/api/trips/${_id}/public`).set(bearer(user));
    const shared = await api().get(`/api/public/trips/${shareToken}`);
    const discover = await api().get('/api/trips/public');
    expect(shared.status).toBe(200);
    expect(shared.body.items[0]).toMatchObject({ title: 'A', day: 1, location: { name: 'A' } });
    expect(discover.body[0].items[0]).toMatchObject({ title: 'A' });
    for (const body of [shared.body, discover.body]) {
      expect(JSON.stringify(body)).not.toMatch(/instagram|savedPlaceId/);
    }
  });

  it('needs a sign-in', async () => {
    for (const path of ['/plan-draft', '/plan', '/add-to-trip']) expect((await api().post(`/api/saved-places${path}`)).status).toBe(401);
  });
});
