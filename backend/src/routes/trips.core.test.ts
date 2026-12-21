import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { Trip } from '../models/Trip';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { addCollaborator, addItem, app, bearer, createTrip, signup, tripBody, type TestUser } from '../test/helpers';

vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

const api = () => supertest(app);
let owner: TestUser;
let other: TestUser;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  owner = await signup({ name: 'Olivia Owner' });
  other = await signup({ name: 'Otto Other' });
});

describe('authentication', () => {
  it.each([
    ['get', '/api/trips'],
    ['post', '/api/trips'],
    ['get', '/api/trips/507f1f77bcf86cd799439011'],
    ['put', '/api/trips/507f1f77bcf86cd799439011'],
    ['delete', '/api/trips/507f1f77bcf86cd799439011'],
    ['post', '/api/trips/507f1f77bcf86cd799439011/items'],
    ['post', '/api/trips/507f1f77bcf86cd799439011/chat'],
    ['post', '/api/trips/507f1f77bcf86cd799439011/sse-token'],
  ] as const)('%s %s needs a signed-in user', async (method, path) => {
    expect((await api()[method](path)).status).toBe(401);
  });
});

describe('POST /api/trips', () => {
  it('creates a trip owned by the caller with a share token and empty collections', async () => {
    const res = await api().post('/api/trips').set(bearer(owner)).send(tripBody());
    expect(res.status).toBe(201);
    expect(res.body.owner).toBe(owner.id);
    expect(res.body.shareToken).toMatch(/^[0-9a-f]{40}$/);
    expect(res.body).toMatchObject({ items: [], collaborators: [], isCompleted: false, isPublic: false });
  });

  it('allows a one-day trip (end equals start)', async () => {
    const res = await api().post('/api/trips').set(bearer(owner)).send(tripBody({ endDate: '2026-06-01' }));
    expect(res.status).toBe(201);
  });

  it.each([
    ['a missing title', { title: undefined }],
    ['an empty title', { title: '' }],
    ['a 201-character title', { title: 'x'.repeat(201) }],
    ['a missing destination', { destination: undefined }],
    ['an unparseable start date', { startDate: 'soon' }],
    ['an end date before the start date', { endDate: '2026-05-01' }],
    ['a latitude out of range', { destinationLat: 91 }],
    ['a longitude out of range', { destinationLng: -181 }],
    ['an overlong description', { description: 'x'.repeat(1001) }],
  ])('rejects %s', async (_label, over) => {
    const res = await api().post('/api/trips').set(bearer(owner)).send(tripBody(over));
    expect(res.status).toBe(400);
  });

  it('trims the title', async () => {
    const res = await api().post('/api/trips').set(bearer(owner)).send(tripBody({ title: '  Rome  ' }));
    expect(res.body.title).toBe('Rome');
  });

  it('caps a free account at 3 trips, and does not count other people\'s trips', async () => {
    for (let i = 0; i < 3; i++) await createTrip(owner, { title: `Trip ${i}` });
    const fourth = await api().post('/api/trips').set(bearer(owner)).send(tripBody());
    expect(fourth.status).toBe(403);
    expect(fourth.body.error).toMatch(/Trip limit reached/);
    expect((await api().post('/api/trips').set(bearer(other)).send(tripBody())).status).toBe(201);
  });

  it('lets an admin create beyond the free limit', async () => {
    const admin = await signup({ email: 'admin@example.com' });
    for (let i = 0; i < 5; i++) await createTrip(admin, { title: `Trip ${i}` });
    expect(await Trip.countDocuments({ owner: admin.id })).toBe(5);
  });
});

describe('GET /api/trips', () => {
  it('lists own and shared trips, soonest first, and nobody else\'s', async () => {
    const later = await createTrip(owner, { title: 'Later', startDate: '2026-09-01', endDate: '2026-09-03' });
    const sooner = await createTrip(owner, { title: 'Sooner', startDate: '2026-07-01', endDate: '2026-07-03' });
    const shared = await createTrip(other, { title: 'Shared', startDate: '2026-08-01', endDate: '2026-08-03' });
    await createTrip(other, { title: 'Private to other' });
    await addCollaborator(other, shared._id, owner);

    const res = await api().get('/api/trips').set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body.map((t: { _id: string }) => t._id)).toEqual([sooner._id, shared._id, later._id]);
  });

  it('hides pending invitee emails from collaborators but not from the owner', async () => {
    const trip = await createTrip(owner);
    await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'future@example.com' });
    await addCollaborator(owner, trip._id, other);

    const asOwner = await api().get('/api/trips').set(bearer(owner));
    const asCollab = await api().get('/api/trips').set(bearer(other));
    expect(asOwner.body[0].pendingCollaborators).toHaveLength(1);
    expect(asCollab.body[0].pendingCollaborators).toEqual([]);
  });
});

describe('GET /api/trips/:id', () => {
  it('returns the trip with owner and collaborator names, without password data', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, other);
    const res = await api().get(`/api/trips/${trip._id}`).set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body.owner).toMatchObject({ name: 'Olivia Owner' });
    expect(res.body.collaborators[0]).toMatchObject({ name: 'Otto Other' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
  });

  it('answers 404 for someone else\'s trip, not 403, so existence is not revealed', async () => {
    const trip = await createTrip(owner);
    expect((await api().get(`/api/trips/${trip._id}`).set(bearer(other))).status).toBe(404);
  });

  it('answers 400 for a malformed id and 404 for an unknown one', async () => {
    expect((await api().get('/api/trips/not-an-id').set(bearer(owner))).status).toBe(400);
    expect((await api().get('/api/trips/507f1f77bcf86cd799439011').set(bearer(owner))).status).toBe(404);
  });
});

describe('PUT /api/trips/:id', () => {
  it('updates only the fields sent', async () => {
    const trip = await createTrip(owner);
    const res = await api().put(`/api/trips/${trip._id}`).set(bearer(owner)).send({ title: 'Renamed' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'Renamed', destination: 'Paris, France' });
  });

  it('lets a collaborator edit the trip, and blocks outsiders', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, other);
    const stranger = await signup();
    expect((await api().put(`/api/trips/${trip._id}`).set(bearer(other)).send({ title: 'By collaborator' })).status).toBe(200);
    expect((await api().put(`/api/trips/${trip._id}`).set(bearer(stranger)).send({ title: 'Nope' })).status).toBe(404);
  });

  it('rejects an end date before the start date, like creation does', async () => {
    const trip = await createTrip(owner);
    const both = await api().put(`/api/trips/${trip._id}`).set(bearer(owner)).send({ startDate: '2026-07-10', endDate: '2026-07-01' });
    expect(both.status).toBe(400);
  });

  it('rejects moving only the end date before the existing start date', async () => {
    const trip = await createTrip(owner); // 2026-06-01 to 2026-06-05
    const res = await api().put(`/api/trips/${trip._id}`).set(bearer(owner)).send({ endDate: '2026-05-01' });
    expect(res.status).toBe(400);
  });

  it('rejects moving only the start date after the existing end date', async () => {
    const trip = await createTrip(owner);
    const res = await api().put(`/api/trips/${trip._id}`).set(bearer(owner)).send({ startDate: '2026-12-01' });
    expect(res.status).toBe(400);
  });

  it('accepts a valid date change', async () => {
    const trip = await createTrip(owner);
    const res = await api().put(`/api/trips/${trip._id}`).set(bearer(owner)).send({ startDate: '2026-06-02', endDate: '2026-06-09' });
    expect(res.status).toBe(200);
    expect(res.body.endDate).toContain('2026-06-09');
  });

  it('does not let a client change the owner, collaborators or share token through update', async () => {
    const trip = await createTrip(owner);
    const res = await api()
      .put(`/api/trips/${trip._id}`)
      .set(bearer(owner))
      .send({ title: 'x', owner: other.id, shareToken: 'hacked', collaborators: [other.id], isPublic: true });
    expect(res.status).toBe(200);
    const stored = await Trip.findById(trip._id);
    expect(stored?.owner.toString()).toBe(owner.id);
    expect(stored?.shareToken).toBe(trip.shareToken);
    expect(stored?.collaborators).toHaveLength(0);
    expect(stored?.isPublic).toBe(false);
  });
});

describe('DELETE /api/trips/:id', () => {
  it('lets only the owner delete', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, other);
    expect((await api().delete(`/api/trips/${trip._id}`).set(bearer(other))).status).toBe(404);
    expect(await Trip.countDocuments()).toBe(1);
    expect((await api().delete(`/api/trips/${trip._id}`).set(bearer(owner))).status).toBe(204);
    expect(await Trip.countDocuments()).toBe(0);
  });

  it('frees a slot under the free-plan trip limit', async () => {
    const trips = [];
    for (let i = 0; i < 3; i++) trips.push(await createTrip(owner));
    await api().delete(`/api/trips/${trips[0]._id}`).set(bearer(owner));
    expect((await api().post('/api/trips').set(bearer(owner)).send(tripBody())).status).toBe(201);
  });
});

describe('itinerary items', () => {
  it('adds an item at the end of its day by default', async () => {
    const trip = await createTrip(owner);
    await addItem(owner, trip._id, { title: 'A' });
    await addItem(owner, trip._id, { title: 'B' });
    const res = await addItem(owner, trip._id, { title: 'C on day 2', day: 2 });
    const positions = Object.fromEntries(res.items.map((i: { title: string; position: number }) => [i.title, i.position]));
    expect(positions).toEqual({ A: 0, B: 1, 'C on day 2': 0 });
  });

  it('stores optional details', async () => {
    const trip = await createTrip(owner);
    const res = await addItem(owner, trip._id, {
      title: 'Dinner', startTime: '19:30', endTime: '21:00', category: 'food', cost: 45.5, notes: 'Book ahead',
      location: { name: 'Le Bistro', address: '1 Rue X', lat: 48.85, lng: 2.35 }, imageUrl: 'https://images.example.com/a.jpg',
    });
    expect(res.items[0]).toMatchObject({ startTime: '19:30', category: 'food', cost: 45.5, location: { name: 'Le Bistro', lat: 48.85 } });
  });

  it.each([
    ['day 0', { day: 0 }],
    ['a fractional day', { day: 1.5 }],
    ['an empty title', { title: '' }],
    ['a 201-character title', { title: 'x'.repeat(201) }],
    ['a negative cost', { cost: -1 }],
    ['an absurd cost', { cost: 2_000_000 }],
    ['an unknown category', { category: 'nightlife' }],
    ['an http image URL', { imageUrl: 'http://images.example.com/a.jpg' }],
    ['a javascript: image URL', { imageUrl: 'javascript:alert(1)' }],
    ['a data: image URL', { imageUrl: 'data:image/png;base64,AAAA' }],
    ['overlong notes', { notes: 'x'.repeat(2001) }],
    ['a latitude out of range', { location: { lat: 100, lng: 0 } }],
  ])('rejects %s', async (_label, over) => {
    const trip = await createTrip(owner);
    const res = await api().post(`/api/trips/${trip._id}/items`).set(bearer(owner)).send({ day: 1, title: 'X', ...over });
    expect(res.status).toBe(400);
  });

  it('stops at 500 items per trip', async () => {
    const trip = await createTrip(owner);
    await Trip.updateOne(
      { _id: trip._id },
      { $set: { items: Array.from({ length: 500 }, (_, i) => ({ day: 1, position: i, title: `Item ${i}` })) } },
    );
    const res = await api().post(`/api/trips/${trip._id}/items`).set(bearer(owner)).send({ day: 1, title: 'One too many' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/500/);
  });

  it('keeps items out of other people\'s trips', async () => {
    const trip = await createTrip(owner);
    expect((await api().post(`/api/trips/${trip._id}/items`).set(bearer(other)).send({ day: 1, title: 'Sneaky' })).status).toBe(404);
  });

  it('updates, partially, and deletes an item', async () => {
    const trip = await createTrip(owner);
    const created = await addItem(owner, trip._id, { title: 'Original', notes: 'keep me' });
    const itemId = created.items[0]._id;

    const updated = await api().put(`/api/trips/${trip._id}/items/${itemId}`).set(bearer(owner)).send({ title: 'Changed' });
    expect(updated.status).toBe(200);
    expect(updated.body.items[0]).toMatchObject({ title: 'Changed', notes: 'keep me' });

    const removed = await api().delete(`/api/trips/${trip._id}/items/${itemId}`).set(bearer(owner));
    expect(removed.status).toBe(200);
    expect(removed.body.items).toHaveLength(0);
  });

  it('answers 404 for an unknown item and 400 for a malformed item id', async () => {
    const trip = await createTrip(owner);
    expect((await api().put(`/api/trips/${trip._id}/items/507f1f77bcf86cd799439011`).set(bearer(owner)).send({ title: 'x' })).status).toBe(404);
    expect((await api().delete(`/api/trips/${trip._id}/items/507f1f77bcf86cd799439011`).set(bearer(owner))).status).toBe(404);
    expect((await api().put(`/api/trips/${trip._id}/items/zzz`).set(bearer(owner)).send({ title: 'x' })).status).toBe(400);
  });

  it('lets an older item keep its stored (non-https) image when the client re-sends it unchanged', async () => {
    const trip = await createTrip(owner);
    const created = await addItem(owner, trip._id, { title: 'Legacy' });
    const itemId = created.items[0]._id;
    await Trip.updateOne({ _id: trip._id, 'items._id': itemId }, { $set: { 'items.$.imageUrl': 'data:image/png;base64,AAAA' } });

    const same = await api().put(`/api/trips/${trip._id}/items/${itemId}`).set(bearer(owner)).send({ title: 'Edited', imageUrl: 'data:image/png;base64,AAAA' });
    expect(same.status).toBe(200);
    const different = await api().put(`/api/trips/${trip._id}/items/${itemId}`).set(bearer(owner)).send({ imageUrl: 'data:image/png;base64,BBBB' });
    expect(different.status).toBe(400);
  });
});

describe('POST /api/trips/:id/reorder', () => {
  it('moves items between days and positions in one call', async () => {
    const trip = await createTrip(owner);
    await addItem(owner, trip._id, { title: 'A' });
    const withB = await addItem(owner, trip._id, { title: 'B' });
    const [a, b] = withB.items;

    const res = await api()
      .post(`/api/trips/${trip._id}/reorder`)
      .set(bearer(owner))
      .send({ items: [{ itemId: b._id, day: 2, position: 0 }, { itemId: a._id, day: 1, position: 0 }] });
    expect(res.status).toBe(200);
    const byTitle = Object.fromEntries(res.body.items.map((i: { title: string }) => [i.title, i]));
    expect(byTitle.B).toMatchObject({ day: 2, position: 0 });
    expect(byTitle.A).toMatchObject({ day: 1, position: 0 });
  });

  it('ignores ids that are not in the trip rather than failing the whole move', async () => {
    const trip = await createTrip(owner);
    const created = await addItem(owner, trip._id, { title: 'A' });
    const res = await api()
      .post(`/api/trips/${trip._id}/reorder`)
      .set(bearer(owner))
      .send({ items: [{ itemId: '507f1f77bcf86cd799439011', day: 3, position: 0 }, { itemId: created.items[0]._id, day: 2, position: 4 }] });
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ day: 2, position: 4 });
  });

  it('validates the payload', async () => {
    const trip = await createTrip(owner);
    const bad = await api().post(`/api/trips/${trip._id}/reorder`).set(bearer(owner)).send({ items: [{ itemId: 'x', day: 0, position: -1 }] });
    expect(bad.status).toBe(400);
  });
});

describe('groups', () => {
  async function tripWithTwoItems() {
    const trip = await createTrip(owner);
    await addItem(owner, trip._id, { title: 'A' });
    const t = await addItem(owner, trip._id, { title: 'B' });
    return { trip, ids: t.items.map((i: { _id: string }) => i._id) as string[] };
  }

  it('creates a group from items, renames it, and dissolves it back to loose items', async () => {
    const { trip, ids } = await tripWithTwoItems();
    const created = await api().post(`/api/trips/${trip._id}/groups`).set(bearer(owner)).send({ title: 'Morning', day: 1, itemIds: ids });
    expect(created.status).toBe(201);
    const group = created.body.groups[0];
    expect(group).toMatchObject({ title: 'Morning', day: 1 });
    expect(created.body.items.every((i: { groupId: string }) => i.groupId === group._id)).toBe(true);

    const renamed = await api().put(`/api/trips/${trip._id}/groups/${group._id}`).set(bearer(owner)).send({ title: 'Brunch' });
    expect(renamed.body.groups[0].title).toBe('Brunch');

    const dissolved = await api().delete(`/api/trips/${trip._id}/groups/${group._id}`).set(bearer(owner));
    expect(dissolved.body.groups).toHaveLength(0);
    expect(dissolved.body.items).toHaveLength(2);
    expect(dissolved.body.items.every((i: { groupId?: string }) => !i.groupId)).toBe(true);
  });

  it('refuses to create a group around items that are not in the trip', async () => {
    const trip = await createTrip(owner);
    const res = await api().post(`/api/trips/${trip._id}/groups`).set(bearer(owner)).send({ title: 'Ghost', day: 1, itemIds: ['507f1f77bcf86cd799439011'] });
    expect(res.status).toBe(400);
    expect((await Trip.findById(trip._id))?.groups).toHaveLength(0);
  });

  it('validates group input and unknown group ids', async () => {
    const { trip, ids } = await tripWithTwoItems();
    expect((await api().post(`/api/trips/${trip._id}/groups`).set(bearer(owner)).send({ title: '', day: 1, itemIds: ids })).status).toBe(400);
    expect((await api().post(`/api/trips/${trip._id}/groups`).set(bearer(owner)).send({ title: 'x', day: 1, itemIds: [] })).status).toBe(400);
    expect((await api().put(`/api/trips/${trip._id}/groups/507f1f77bcf86cd799439011`).set(bearer(owner)).send({ title: 'x' })).status).toBe(404);
    expect((await api().delete(`/api/trips/${trip._id}/groups/507f1f77bcf86cd799439011`).set(bearer(owner))).status).toBe(404);
  });

  it('moves a group\'s items to the new day when the group is reordered onto it', async () => {
    const { trip, ids } = await tripWithTwoItems();
    const created = await api().post(`/api/trips/${trip._id}/groups`).set(bearer(owner)).send({ title: 'G', day: 1, itemIds: ids });
    const gid = created.body.groups[0]._id;
    const res = await api().post(`/api/trips/${trip._id}/reorder`).set(bearer(owner)).send({ items: [], groups: [{ groupId: gid, day: 3, position: 0 }] });
    expect(res.body.groups[0].day).toBe(3);
    expect(res.body.items.every((i: { day: number }) => i.day === 3)).toBe(true);
  });
});

describe('reactions', () => {
  it('toggles a reaction on and off per user, keeping other people\'s', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, other);
    const created = await addItem(owner, trip._id, { title: 'Dinner' });
    const itemId = created.items[0]._id;
    const react = (u: TestUser, emoji: string) => api().put(`/api/trips/${trip._id}/items/${itemId}/react`).set(bearer(u)).send({ emoji });

    const first = await react(owner, '👍');
    expect(first.body.items[0].reactions).toEqual([{ emoji: '👍', userIds: [owner.id] }]);
    const second = await react(other, '👍');
    expect(second.body.items[0].reactions[0].userIds).toEqual([owner.id, other.id]);
    const off = await react(owner, '👍');
    expect(off.body.items[0].reactions[0].userIds).toEqual([other.id]);
  });

  it('only allows the fixed emoji set', async () => {
    const trip = await createTrip(owner);
    const created = await addItem(owner, trip._id);
    const res = await api().put(`/api/trips/${trip._id}/items/${created.items[0]._id}/react`).set(bearer(owner)).send({ emoji: '💩' });
    expect(res.status).toBe(400);
  });
});
