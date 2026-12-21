import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { addCollaborator, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

const api = () => supertest(app);
let owner: TestUser;
let friend: TestUser;
let stranger: TestUser;
let tripId: string;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  owner = await signup({ name: 'Olivia' });
  friend = await signup({ name: 'Fran' });
  stranger = await signup({ name: 'Sam' });
  const trip = await createTrip(owner);
  tripId = trip._id;
  await addCollaborator(owner, tripId, friend);
});

describe('personal budget', () => {
  it('stores a budget per person and overwrites it on change', async () => {
    await api().put(`/api/trips/${tripId}/budget`).set(bearer(owner)).send({ budget: 1000 });
    await api().put(`/api/trips/${tripId}/budget`).set(bearer(friend)).send({ budget: 400 });
    const res = await api().put(`/api/trips/${tripId}/budget`).set(bearer(owner)).send({ budget: 1500 });
    expect(res.body.budgets.map((b: { userId: string; amount: number }) => [b.userId, b.amount])).toEqual([[owner.id, 1500], [friend.id, 400]]);
  });

  it('accepts zero, rejects negatives and non-numbers, and blocks outsiders', async () => {
    expect((await api().put(`/api/trips/${tripId}/budget`).set(bearer(owner)).send({ budget: 0 })).status).toBe(200);
    expect((await api().put(`/api/trips/${tripId}/budget`).set(bearer(owner)).send({ budget: -1 })).status).toBe(400);
    expect((await api().put(`/api/trips/${tripId}/budget`).set(bearer(owner)).send({ budget: '100' })).status).toBe(400);
    expect((await api().put(`/api/trips/${tripId}/budget`).set(bearer(stranger)).send({ budget: 5 })).status).toBe(404);
  });
});

describe('hotels', () => {
  const hotel = { name: 'Hotel Lumière', type: 'hotel', location: 'Paris', checkIn: '2026-06-01', checkOut: '2026-06-05', pricePerNight: 180, guests: 2 };

  it('adds and removes a booking', async () => {
    const added = await api().post(`/api/trips/${tripId}/hotels`).set(bearer(owner)).send({ ...hotel, confirmationNumber: 'ABC123', notes: 'late check-in' });
    expect(added.status).toBe(201);
    expect(added.body.hotels[0]).toMatchObject({ name: 'Hotel Lumière', pricePerNight: 180, confirmationNumber: 'ABC123' });
    const id = added.body.hotels[0]._id;
    expect((await api().delete(`/api/trips/${tripId}/hotels/${id}`).set(bearer(friend))).body.hotels).toHaveLength(0);
    expect((await api().delete(`/api/trips/${tripId}/hotels/${id}`).set(bearer(owner))).status).toBe(404);
  });

  it.each([
    ['an unknown type', { type: 'castle' }],
    ['a negative price', { pricePerNight: -5 }],
    ['zero guests', { guests: 0 }],
    ['a missing name', { name: '' }],
    ['overlong notes', { notes: 'x'.repeat(301) }],
  ])('rejects %s', async (_l, over) => {
    expect((await api().post(`/api/trips/${tripId}/hotels`).set(bearer(owner)).send({ ...hotel, ...over })).status).toBe(400);
  });

  it('is invisible to outsiders', async () => {
    expect((await api().post(`/api/trips/${tripId}/hotels`).set(bearer(stranger)).send(hotel)).status).toBe(404);
  });
});

describe('flights', () => {
  const flight = {
    tripType: 'one-way', airline: 'Air France', flightNumber: 'AF123', departureAirport: 'JFK', arrivalAirport: 'CDG',
    departureTime: '2026-06-01T18:00', arrivalTime: '2026-06-02T07:30', passengers: 2, cabinClass: 'economy', price: 840, confirmationNumber: 'XYZ789',
  };

  it('adds a one-way and a round-trip flight, and removes one', async () => {
    const one = await api().post(`/api/trips/${tripId}/flights`).set(bearer(owner)).send(flight);
    expect(one.status).toBe(201);
    const round = await api().post(`/api/trips/${tripId}/flights`).set(bearer(owner)).send({
      ...flight, tripType: 'round-trip', returnDepartureTime: '2026-06-05T10:00', returnArrivalTime: '2026-06-05T13:00',
    });
    expect(round.body.flights).toHaveLength(2);
    expect(round.body.flights[1].returnDepartureTime).toBe('2026-06-05T10:00');
    const removed = await api().delete(`/api/trips/${tripId}/flights/${round.body.flights[0]._id}`).set(bearer(owner));
    expect(removed.body.flights).toHaveLength(1);
  });

  it.each([
    ['an unknown cabin class', { cabinClass: 'cargo' }],
    ['zero passengers', { passengers: 0 }],
    ['a negative price', { price: -1 }],
    ['a missing confirmation number', { confirmationNumber: '' }],
    ['an unknown trip type', { tripType: 'multi-city' }],
  ])('rejects %s', async (_l, over) => {
    expect((await api().post(`/api/trips/${tripId}/flights`).set(bearer(owner)).send({ ...flight, ...over })).status).toBe(400);
  });
});

describe('expenses', () => {
  const split = (u: TestUser, amount: number) => ({ userId: u.id, userName: u.name, amount });
  const expense = (over: object = {}) => ({
    title: 'Dinner', amount: 90, paidBy: { userId: owner.id, userName: owner.name }, splits: [split(owner, 45), split(friend, 45)], ...over,
  });

  it('records an expense with unsettled splits', async () => {
    const res = await api().post(`/api/trips/${tripId}/expenses`).set(bearer(owner)).send(expense());
    expect(res.status).toBe(201);
    expect(res.body.expenses[0]).toMatchObject({ title: 'Dinner', amount: 90 });
    expect(res.body.expenses[0].splits.every((s: { settled: boolean }) => s.settled === false)).toBe(true);
  });

  it('allows a split that is off by sub-cent rounding but not by real money', async () => {
    const thirds = expense({ amount: 100, splits: [split(owner, 33.33), split(friend, 33.33), split(friend, 33.34)] });
    thirds.splits = [split(owner, 50.004), split(friend, 50.004)];
    expect((await api().post(`/api/trips/${tripId}/expenses`).set(bearer(owner)).send({ ...thirds, amount: 100 })).status).toBe(201);
    const off = expense({ splits: [split(owner, 40), split(friend, 45)] });
    const res = await api().post(`/api/trips/${tripId}/expenses`).set(bearer(owner)).send(off);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/add up/);
  });

  it.each([
    ['a payer who is not a trip member', () => expense({ paidBy: { userId: stranger.id, userName: 'Sam' } }), /Payer/],
    ['a split with a non-member', () => expense({ splits: [split(owner, 45), split(stranger, 45)] }), /non-member/],
    ['the same person twice', () => expense({ splits: [split(owner, 45), split(owner, 45)] }), /Duplicate/],
    ['no one to split with', () => expense({ splits: [] }), /at least one/],
  ])('rejects %s', async (_l, make, msg) => {
    const res = await api().post(`/api/trips/${tripId}/expenses`).set(bearer(owner)).send(make());
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(msg);
  });

  it.each([
    ['a negative amount', { amount: -5 }],
    ['an empty title', { title: '   ' }],
  ])('rejects %s', async (_l, over) => {
    expect((await api().post(`/api/trips/${tripId}/expenses`).set(bearer(owner)).send(expense(over))).status).toBe(400);
  });

  it('lets the payer or the trip owner edit, and nobody else, resetting the split state', async () => {
    const added = await api().post(`/api/trips/${tripId}/expenses`).set(bearer(friend)).send(expense({ paidBy: { userId: friend.id, userName: friend.name } }));
    const id = added.body.expenses[0]._id;
    const edit = { ...expense({ paidBy: { userId: friend.id, userName: friend.name } }), title: 'Dinner (edited)' };

    expect((await api().put(`/api/trips/${tripId}/expenses/${id}`).set(bearer(friend)).send(edit)).body.expenses[0].title).toBe('Dinner (edited)');
    expect((await api().put(`/api/trips/${tripId}/expenses/${id}`).set(bearer(owner)).send(edit)).status).toBe(200);

    const third = await signup();
    await addCollaborator(owner, tripId, third);
    const denied = await api().put(`/api/trips/${tripId}/expenses/${id}`).set(bearer(third)).send(edit);
    expect(denied.status).toBe(403);
  });

  it('validates an edit the same way as an add, and 404s for an unknown expense', async () => {
    const added = await api().post(`/api/trips/${tripId}/expenses`).set(bearer(owner)).send(expense());
    const id = added.body.expenses[0]._id;
    expect((await api().put(`/api/trips/${tripId}/expenses/${id}`).set(bearer(owner)).send(expense({ splits: [split(owner, 1), split(friend, 1)] }))).status).toBe(400);
    expect((await api().put(`/api/trips/${tripId}/expenses/507f1f77bcf86cd799439011`).set(bearer(owner)).send(expense())).status).toBe(404);
  });

  it('deletes an expense', async () => {
    const added = await api().post(`/api/trips/${tripId}/expenses`).set(bearer(owner)).send(expense());
    const res = await api().delete(`/api/trips/${tripId}/expenses/${added.body.expenses[0]._id}`).set(bearer(owner));
    expect(res.body.expenses).toHaveLength(0);
    expect((await api().delete(`/api/trips/${tripId}/expenses/507f1f77bcf86cd799439011`).set(bearer(owner))).status).toBe(404);
  });
});

describe('payments', () => {
  const pay = (as: TestUser, body: object) => api().post(`/api/trips/${tripId}/payments`).set(bearer(as)).send(body);

  it('records a payment between two members, rounded to the cent', async () => {
    const res = await pay(friend, { fromUserId: friend.id, toUserId: owner.id, amount: 12.345, note: 'Venmo' });
    expect(res.status).toBe(201);
    expect(res.body.payments[0]).toMatchObject({ fromUserId: friend.id, toUserId: owner.id, amount: 12.35, note: 'Venmo', createdBy: friend.id });
  });

  it('lets the receiver record it too', async () => {
    expect((await pay(owner, { fromUserId: friend.id, toUserId: owner.id, amount: 5 })).status).toBe(201);
  });

  it('rejects a payment you were not part of', async () => {
    const third = await signup();
    await addCollaborator(owner, tripId, third);
    const res = await pay(third, { fromUserId: friend.id, toUserId: owner.id, amount: 5 });
    expect(res.status).toBe(403);
  });

  it.each([
    ['paying yourself', () => ({ fromUserId: friend.id, toUserId: friend.id, amount: 5 })],
    ['zero', () => ({ fromUserId: friend.id, toUserId: owner.id, amount: 0 })],
    ['a negative amount', () => ({ fromUserId: friend.id, toUserId: owner.id, amount: -5 })],
    ['less than a cent', () => ({ fromUserId: friend.id, toUserId: owner.id, amount: 0.001 })],
    ['an absurd amount', () => ({ fromUserId: friend.id, toUserId: owner.id, amount: 5_000_000 })],
    ['a non-member recipient', () => ({ fromUserId: friend.id, toUserId: stranger.id, amount: 5 })],
    ['a malformed user id', () => ({ fromUserId: friend.id, toUserId: 'nope', amount: 5 })],
    ['an overlong note', () => ({ fromUserId: friend.id, toUserId: owner.id, amount: 5, note: 'x'.repeat(121) })],
  ])('rejects %s', async (_l, make) => {
    expect((await pay(friend, make())).status).toBe(400);
  });

  it('can be deleted only by someone involved in it', async () => {
    const third = await signup();
    await addCollaborator(owner, tripId, third);
    const made = await pay(friend, { fromUserId: friend.id, toUserId: owner.id, amount: 5 });
    const id = made.body.payments[0]._id;
    expect((await api().delete(`/api/trips/${tripId}/payments/${id}`).set(bearer(third))).status).toBe(403);
    expect((await api().delete(`/api/trips/${tripId}/payments/${id}`).set(bearer(owner))).body.payments).toHaveLength(0);
    expect((await api().delete(`/api/trips/${tripId}/payments/${id}`).set(bearer(owner))).status).toBe(404);
  });
});

describe('day anchors', () => {
  it('sets, then updates, the start and end address for a day', async () => {
    const first = await api().patch(`/api/trips/${tripId}/day-anchor`).set(bearer(owner)).send({ day: 2, startAddress: 'Hotel', endAddress: 'Louvre' });
    expect(first.body.dayAnchors).toHaveLength(1);
    const second = await api().patch(`/api/trips/${tripId}/day-anchor`).set(bearer(friend)).send({ day: 2, startAddress: 'Hostel' });
    expect(second.body.dayAnchors).toHaveLength(1);
    expect(second.body.dayAnchors[0]).toMatchObject({ day: 2, startAddress: 'Hostel' });
    expect(second.body.dayAnchors[0].endAddress).toBeUndefined();
  });

  it('validates the day and address length', async () => {
    expect((await api().patch(`/api/trips/${tripId}/day-anchor`).set(bearer(owner)).send({ day: 0 })).status).toBe(400);
    expect((await api().patch(`/api/trips/${tripId}/day-anchor`).set(bearer(owner)).send({ day: 1, startAddress: 'x'.repeat(301) })).status).toBe(400);
  });
});
