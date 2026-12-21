import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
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
vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

const reply = (text: string) => ({ content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 10 } });
const api = () => supertest(app);
let user: TestUser;
let tripId: string;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  ai.create.mockReset();
  user = await signup();
  tripId = (await createTrip(user))._id;
});

const hotel = { name: 'Hotel X', type: 'hotel', location: 'Paris', checkIn: '2026-06-01', checkOut: '2026-06-05', pricePerNight: 120, guests: 2 };

describe.each([
  ['hotels', 'parse', hotel],
  ['flights', 'parse', { tripType: 'one-way', airline: 'AF', flightNumber: 'AF1' }],
])('POST /api/trips/:id/%s/%s', (kind, _p, payload) => {
  const url = () => `/api/trips/${tripId}/${kind}/parse`;

  it('returns the structured booking the model extracted', async () => {
    ai.create.mockResolvedValue(reply(JSON.stringify(payload)));
    const res = await api().post(url()).set(bearer(user)).send({ text: 'Your booking is confirmed...' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(payload);
  });

  it('copes with a model that wraps the JSON in prose or code fences', async () => {
    ai.create.mockResolvedValue(reply('Here you go:\n```json\n' + JSON.stringify(payload) + '\n```'));
    const res = await api().post(url()).set(bearer(user)).send({ text: 'confirmation' });
    expect(res.body).toEqual(payload);
  });

  it('answers 422 when the model returns no JSON at all', async () => {
    ai.create.mockResolvedValue(reply('Sorry, I cannot read that.'));
    expect((await api().post(url()).set(bearer(user)).send({ text: 'garbage' })).status).toBe(422);
  });

  it('answers 422, not a server error, when the model returns broken JSON', async () => {
    ai.create.mockResolvedValue(reply('{ "name": oops, }'));
    const res = await api().post(url()).set(bearer(user)).send({ text: 'confirmation' });
    expect(res.status).toBe(422);
  });

  it.each([
    ['empty text', { text: '' }],
    ['no text', {}],
    ['more than 12,000 characters', { text: 'x'.repeat(12_001) }],
  ])('rejects %s without spending any AI quota', async (_l, body) => {
    const res = await api().post(url()).set(bearer(user)).send(body);
    expect(res.status).toBe(400);
    expect((await User.findById(user.id))?.aiUsage.count).toBe(0);
    expect(ai.create).not.toHaveBeenCalled();
  });

  it('spends one unit of daily AI quota per successful import, and stops at the limit', async () => {
    ai.create.mockResolvedValue(reply(JSON.stringify(payload)));
    for (let i = 0; i < 5; i++) expect((await api().post(url()).set(bearer(user)).send({ text: 'x' })).status).toBe(200);
    const blocked = await api().post(url()).set(bearer(user)).send({ text: 'x' });
    expect(blocked.status).toBe(429);
    expect(ai.create).toHaveBeenCalledTimes(5);
  });

  it('needs a sign-in', async () => {
    expect((await api().post(url()).send({ text: 'x' })).status).toBe(401);
  });

  it('puts the pasted confirmation text in the prompt', async () => {
    ai.create.mockResolvedValue(reply(JSON.stringify(payload)));
    await api().post(url()).set(bearer(user)).send({ text: 'CONFIRMATION-CODE-ZZ9' });
    expect(ai.create.mock.calls[0][0].messages[0].content).toContain('CONFIRMATION-CODE-ZZ9');
  });
});
