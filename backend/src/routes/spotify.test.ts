import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import supertest from 'supertest';
import { env } from '../config/env';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { addCollaborator, addItem, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

const spotify = vi.hoisted(() => ({ exchange: vi.fn(), userId: vi.fn(), create: vi.fn() }));
vi.mock('../lib/spotify', async (orig) => ({
  ...(await orig<typeof import('../lib/spotify')>()),
  exchangeCodeForToken: spotify.exchange,
  getSpotifyUserId: spotify.userId,
  createPlaylistForTrip: spotify.create,
}));
vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

const api = () => supertest(app);
let owner: TestUser;
let tripId: string;
const WEB = 'https://voyagetravel.app';

const stateFor = (over: Record<string, unknown> = {}, opts: jwt.SignOptions = { expiresIn: '10m' }) =>
  jwt.sign({ tripId, userId: owner.id, native: false, ...over }, env.jwtSecret, opts);
const callback = (query: Record<string, string>) => api().get('/api/spotify/callback').query(query).redirects(0);

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  spotify.exchange.mockReset().mockResolvedValue('spotify-access');
  spotify.userId.mockReset().mockResolvedValue('spotify-user');
  spotify.create.mockReset().mockResolvedValue('https://open.spotify.com/playlist/abc');
  owner = await signup();
  tripId = (await createTrip(owner))._id;
  await api().post(`/api/trips/${tripId}/playlist`).set(bearer(owner)).send({ spotifyId: 'sp1', title: 'T', artist: 'A' });
});
afterEach(() => vi.unstubAllGlobals());

describe('successful export', () => {
  it('creates the playlist from the trip\'s tracks and sends a browser back to the trip with the playlist link', async () => {
    const res = await callback({ code: 'c', state: stateFor() });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${WEB}/trips/${tripId}?playlist_exported=${encodeURIComponent('https://open.spotify.com/playlist/abc')}`);
    expect(spotify.create).toHaveBeenCalledWith('spotify-access', 'spotify-user', 'Paris Getaway', ['sp1']);
    expect(spotify.exchange.mock.calls[0][1]).toMatch(/\/api\/spotify\/callback$/);
  });

  it('sends the native app back through its voyage:// link instead', async () => {
    const res = await callback({ code: 'c', state: stateFor({ native: true }) });
    const location = new URL(res.headers.location);
    expect(location.protocol).toBe('voyage:');
    const path = location.searchParams.get('path')!;
    expect(path.startsWith(`/trips/${tripId}?playlist_exported=`)).toBe(true);
  });

  it('works for a collaborator, not just the owner', async () => {
    const friend = await signup();
    await addCollaborator(owner, tripId, friend);
    const res = await callback({ code: 'c', state: stateFor({ userId: friend.id }) });
    expect(res.headers.location).toContain('playlist_exported=');
  });
});

describe('failures land somewhere useful, in the same place the user started from', () => {
  it('rejects a state that was not signed by us, or has expired', async () => {
    const forged = jwt.sign({ tripId, userId: owner.id }, 'another-secret-another-secret-another!!');
    expect((await callback({ code: 'c', state: forged })).headers.location).toBe(`${WEB}/?spotify_error=invalid_state`);
    expect((await callback({ code: 'c', state: stateFor({}, { expiresIn: -5 }) })).headers.location).toBe(`${WEB}/?spotify_error=invalid_state`);
    expect((await callback({ code: 'c' })).headers.location).toBe(`${WEB}/?spotify_error=invalid_state`);
    expect(spotify.exchange).not.toHaveBeenCalled();
  });

  it('reports a refused Spotify consent screen on the trip, in the browser', async () => {
    const res = await callback({ error: 'access_denied', state: stateFor() });
    expect(res.headers.location).toBe(`${WEB}/trips/${tripId}?spotify_error=access_denied`);
  });

  it('reports a refused consent screen back inside the app when the export started there', async () => {
    const res = await callback({ error: 'access_denied', state: stateFor({ native: true }) });
    const location = new URL(res.headers.location);
    expect(location.protocol).toBe('voyage:');
    expect(location.searchParams.get('path')).toBe(`/trips/${tripId}?spotify_error=access_denied`);
  });

  it('refuses someone who is not a member of the trip', async () => {
    const stranger = await signup();
    const res = await callback({ code: 'c', state: stateFor({ userId: stranger.id }) });
    expect(res.headers.location).toBe(`${WEB}/?spotify_error=forbidden`);
    expect(spotify.create).not.toHaveBeenCalled();
  });

  it('reports a trip that was deleted in the meantime', async () => {
    await api().delete(`/api/trips/${tripId}`).set(bearer(owner));
    expect((await callback({ code: 'c', state: stateFor() })).headers.location).toBe(`${WEB}/?spotify_error=trip_not_found`);
  });

  it('reports a Spotify failure on the trip, and never leaks the error', async () => {
    spotify.create.mockRejectedValue(new Error('Spotify 500 secret detail'));
    const res = await callback({ code: 'c', state: stateFor() });
    expect(res.headers.location).toBe(`${WEB}/trips/${tripId}?spotify_error=export_failed`);
  });

  it('uses the web origin even when a native origin is listed first in CLIENT_ORIGIN', async () => {
    const saved = env.clientOrigins;
    env.clientOrigins = ['capacitor://localhost', ...saved];
    try {
      expect((await callback({ code: 'c' })).headers.location).toBe(`${WEB}/?spotify_error=invalid_state`);
    } finally {
      env.clientOrigins = saved;
    }
  });
});

describe('lib/spotify createPlaylistForTrip', () => {
  const calls: Array<{ url: string; body?: { uris?: string[] } }> = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
      return url.endsWith('/playlists')
        ? { ok: true, json: async () => ({ id: 'pl1', external_urls: { spotify: 'https://open.spotify.com/playlist/pl1' } }) }
        : { ok: true, json: async () => ({}) };
    }));
  });

  it('adds tracks in batches of at most 100, since Spotify rejects larger requests', async () => {
    const { createPlaylistForTrip } = await vi.importActual<typeof import('../lib/spotify')>('../lib/spotify');
    const ids = Array.from({ length: 230 }, (_, i) => `t${i}`);
    const url = await createPlaylistForTrip('tok', 'user', 'Big trip', ids);
    expect(url).toBe('https://open.spotify.com/playlist/pl1');
    const adds = calls.filter((c) => c.body?.uris);
    expect(adds.map((c) => c.body!.uris!.length)).toEqual([100, 100, 30]);
    expect(adds[0].body!.uris![0]).toBe('spotify:track:t0');
    expect(adds[2].body!.uris!.at(-1)).toBe('spotify:track:t229');
  });

  it('skips the add call for an empty playlist', async () => {
    const { createPlaylistForTrip } = await vi.importActual<typeof import('../lib/spotify')>('../lib/spotify');
    await createPlaylistForTrip('tok', 'user', 'Empty', []);
    expect(calls).toHaveLength(1);
  });
});

describe('export link', () => {
  it('needs a trip the user can access', async () => {
    const stranger = await signup();
    expect((await api().get(`/api/trips/${tripId}/playlist/export`).set(bearer(stranger))).status).toBe(404);
  });
});
