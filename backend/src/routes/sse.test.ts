import http from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { addCollaborator, addItem, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

let server: http.Server;
let base: string;
let owner: TestUser;
let friend: TestUser;
let stranger: TestUser;
let tripId: string;
const openStreams: http.ClientRequest[] = [];

interface Stream {
  status: number;
  headers: http.IncomingHttpHeaders;
  /** Resolves when `count` "updated" events have been received, or rejects on timeout. */
  updates(count: number, timeoutMs?: number): Promise<void>;
  received(): number;
  close(): void;
}

/** Opens a real SSE connection and counts "updated" events. */
function openEvents(trip: string, token: string): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const req = http.get(`${base}/api/trips/${trip}/events?token=${encodeURIComponent(token)}`, (res) => {
      let buffer = '';
      let count = 0;
      const waiters: Array<{ count: number; resolve: () => void }> = [];
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        count = (buffer.match(/event: updated/g) ?? []).length;
        waiters.filter((w) => count >= w.count).forEach((w) => w.resolve());
      });
      resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        received: () => count,
        updates: (n, timeoutMs = 3000) =>
          new Promise<void>((ok, fail) => {
            if (count >= n) return ok();
            const timer = setTimeout(() => fail(new Error(`timed out waiting for ${n} update event(s); got ${count}`)), timeoutMs);
            waiters.push({ count: n, resolve: () => { clearTimeout(timer); ok(); } });
          }),
        close: () => req.destroy(),
      });
    });
    req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
    openStreams.push(req);
  });
}

const sseToken = async (u: TestUser, trip = tripId) => (await supertest(app).post(`/api/trips/${trip}/sse-token`).set(bearer(u))).body.token as string;
const quietFor = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  await connectTestDb();
  await new Promise<void>((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  openStreams.forEach((r) => r.destroy());
  await new Promise((r) => server.close(r));
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearDb();
  owner = await signup({ name: 'Olivia' });
  friend = await signup({ name: 'Fran' });
  stranger = await signup({ name: 'Sam' });
  tripId = (await createTrip(owner))._id;
  await addCollaborator(owner, tripId, friend);
});

describe('issuing an SSE token', () => {
  it('gives members a token, and outsiders and anonymous callers nothing', async () => {
    expect((await supertest(app).post(`/api/trips/${tripId}/sse-token`).set(bearer(friend))).body.token).toMatch(/^[0-9a-f]{64}$/);
    expect((await supertest(app).post(`/api/trips/${tripId}/sse-token`).set(bearer(stranger))).status).toBe(404);
    expect((await supertest(app).post(`/api/trips/${tripId}/sse-token`)).status).toBe(401);
    expect((await supertest(app).post('/api/trips/not-an-id/sse-token').set(bearer(owner))).status).toBe(400);
  });
});

describe('connecting to the event stream', () => {
  it('rejects a missing, bogus or malformed-trip request', async () => {
    expect((await supertest(app).get(`/api/trips/${tripId}/events`)).status).toBe(401);
    expect((await supertest(app).get(`/api/trips/${tripId}/events?token=bogus`)).status).toBe(401);
    expect((await supertest(app).get(`/api/trips/zzz/events?token=${await sseToken(owner)}`)).status).toBe(400);
  });

  it('opens an event-stream for a valid token', async () => {
    const s = await openEvents(tripId, await sseToken(owner));
    expect(s.status).toBe(200);
    expect(s.headers['content-type']).toMatch(/text\/event-stream/);
    expect(s.headers['cache-control']).toBe('no-cache');
    s.close();
  });

  it('spends the token: a replay is refused (why the client must fetch a fresh one on every reconnect)', async () => {
    const token = await sseToken(owner);
    const first = await openEvents(tripId, token);
    expect(first.status).toBe(200);
    first.close();
    expect((await openEvents(tripId, token)).status).toBe(401);
  });

  it('refuses a token that was issued for a different trip', async () => {
    const otherTrip = (await createTrip(owner, { title: 'Other' }))._id;
    const token = await sseToken(owner, otherTrip);
    expect((await openEvents(tripId, token)).status).toBe(401);
  });

  it('re-checks membership on connect, so a person removed after getting a token is turned away', async () => {
    const token = await sseToken(friend);
    await supertest(app).delete(`/api/trips/${tripId}/collaborators/${friend.id}`).set(bearer(owner));
    expect((await openEvents(tripId, token)).status).toBe(404);
  });
});

describe('live updates', () => {
  it('pushes an update to a collaborator when the owner changes the itinerary', async () => {
    const s = await openEvents(tripId, await sseToken(friend));
    await addItem(owner, tripId, { title: 'Louvre' });
    await s.updates(1);
    s.close();
  });

  it('pushes to every connected member of that trip, and only that trip', async () => {
    const otherTrip = (await createTrip(owner, { title: 'Elsewhere' }))._id;
    const a = await openEvents(tripId, await sseToken(owner));
    const b = await openEvents(tripId, await sseToken(friend));
    const elsewhere = await openEvents(otherTrip, await sseToken(owner, otherTrip));

    await addItem(friend, tripId, { title: 'Dinner' });
    await Promise.all([a.updates(1), b.updates(1)]);
    await quietFor(150);
    expect(elsewhere.received()).toBe(0);
    [a, b, elsewhere].forEach((s) => s.close());
  });

  it('pushes when the trip\'s own details (title, dates) are edited', async () => {
    const s = await openEvents(tripId, await sseToken(friend));
    await supertest(app).put(`/api/trips/${tripId}`).set(bearer(owner)).send({ title: 'Renamed' });
    await s.updates(1);
    s.close();
  });

  it('pushes for guest photo uploads made through the share link', async () => {
    const shareToken = (await supertest(app).get(`/api/trips/${tripId}`).set(bearer(owner))).body.shareToken;
    const s = await openEvents(tripId, await sseToken(owner));
    await supertest(app)
      .post(`/api/public/${shareToken}/photos`)
      .send({ url: 'https://res.cloudinary.com/dge3aejes/image/upload/x.jpg' });
    await s.updates(1);
    s.close();
  });

  it('stops delivering to a client that disconnected, without disturbing the others', async () => {
    const gone = await openEvents(tripId, await sseToken(owner));
    const stays = await openEvents(tripId, await sseToken(friend));
    gone.close();
    await quietFor(100);
    await addItem(friend, tripId, { title: 'After disconnect' });
    await stays.updates(1);
    expect(gone.received()).toBe(0);
    stays.close();
  });
});
