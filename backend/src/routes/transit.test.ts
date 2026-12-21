import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, signup, type TestUser } from '../test/helpers';

const api = () => supertest(app);
const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;
let user: TestUser;

// Times Sq-42 St, N/Q/R/W platform (stop R16) and 1/2/3 platform (stop 127).
const TIMES_SQ = { lat: 40.7547, lng: -73.9868 };

/** A feed with trips arriving at the given stops, `minutes` from now. */
function feed(arrivals: Array<{ route: string; stop: string; minutes: number }>): Uint8Array {
  const nowSec = Math.floor(Date.now() / 1000);
  return FeedMessage.encode(
    FeedMessage.create({
      header: { gtfsRealtimeVersion: '2.0' },
      entity: arrivals.map((a, i) => ({
        id: String(i),
        tripUpdate: {
          trip: { routeId: a.route },
          stopTimeUpdate: [{ stopId: a.stop, arrival: { time: nowSec + a.minutes * 60 } }],
        },
      })),
    }),
  ).finish();
}

/** Only the N/Q/R/W feed carries the trains; every other line group's feed is empty, as in real life. */
function stubFeeds(arrivals: Array<{ route: string; stop: string; minutes: number }>) {
  const fetchMock = vi.fn(async (url: string) => ({
    ok: true,
    // Copy into an exact-size buffer: protobuf's output sits in a shared pool that .buffer would expose whole.
    arrayBuffer: async () => Uint8Array.from(feed(url.includes('nqrw') ? arrivals : [])).buffer,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// The MTA module caches each feed for 25 seconds. Jump the clock past that between tests so
// every test sees its own feed instead of the previous test's.
let testNumber = 0;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  user = await signup();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ++testNumber * 60_000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('GET /api/transit/nearby', () => {
  it('needs a sign-in', async () => {
    expect((await api().get('/api/transit/nearby').query(TIMES_SQ)).status).toBe(401);
  });

  it.each([
    ['no coordinates', {}],
    ['a latitude over 90', { lat: 91, lng: 0 }],
    ['a longitude under -180', { lat: 0, lng: -181 }],
    ['non-numeric input', { lat: 'north', lng: 'west' }],
  ])('rejects %s', async (_l, q) => {
    expect((await api().get('/api/transit/nearby').set(bearer(user)).query(q)).status).toBe(400);
  });

  it('returns no stations away from the subway, without calling the MTA', async () => {
    const fetchMock = stubFeeds([]);
    const res = await api().get('/api/transit/nearby').set(bearer(user)).query({ lat: 48.8584, lng: 2.2945 }); // Paris
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ stations: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('finds the nearby station with upcoming trains, soonest first, labelled by direction', async () => {
    stubFeeds([
      { route: 'N', stop: 'R16N', minutes: 7 },
      { route: 'N', stop: 'R16N', minutes: 2 },
      { route: 'Q', stop: 'R16S', minutes: 4 },
    ]);
    const res = await api().get('/api/transit/nearby').set(bearer(user)).query(TIMES_SQ);
    expect(res.status).toBe(200);
    const station = res.body.stations[0];
    expect(station).toMatchObject({ name: 'Times Sq-42 St', complexId: '611' });
    expect(station.distanceMeters).toBeLessThan(200);
    expect(station.lines).toEqual(expect.arrayContaining(['N', 'Q', 'R', 'W', '1', '2', '3']));
    expect(station.arrivals.map((a: { route: string; minutes: number }) => [a.route, a.minutes])).toEqual([['N', 2], ['Q', 4], ['N', 7]]);
    expect(station.arrivals[0]).toMatchObject({ direction: 'N', directionLabel: 'Uptown' });
    expect(station.arrivals[1]).toMatchObject({ direction: 'S', directionLabel: 'Downtown' });
  });

  it('shows at most three trains per route and direction, and ignores trains that already left', async () => {
    stubFeeds([
      ...[1, 2, 3, 4, 5].map((m) => ({ route: 'N', stop: 'R16N', minutes: m })),
      { route: 'Q', stop: 'R16N', minutes: -5 },
    ]);
    const res = await api().get('/api/transit/nearby').set(bearer(user)).query(TIMES_SQ);
    const arrivals = res.body.stations[0].arrivals as { route: string; minutes: number }[];
    expect(arrivals.filter((a) => a.route === 'N')).toHaveLength(3);
    expect(arrivals.some((a) => a.route === 'Q')).toBe(false);
  });

  it('still answers, with no arrivals, when the MTA feed is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    const res = await api().get('/api/transit/nearby').set(bearer(user)).query(TIMES_SQ);
    expect(res.status).toBe(200);
    expect(res.body.stations[0].arrivals).toEqual([]);
  });
});
