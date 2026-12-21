import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import supertest from 'supertest';
import { env } from '../config/env';
import { Trip } from '../models/Trip';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { CLOUDINARY_URL, addCollaborator, addItem, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

const mailer = vi.hoisted(() => ({ invite: vi.fn(async (..._a: unknown[]) => undefined) }));
vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: mailer.invite,
  sendReviewRequestEmail: vi.fn(),
}));
const spotify = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('../lib/spotify', async (orig) => ({ ...(await orig<typeof import('../lib/spotify')>()), searchTracks: spotify.search }));
const vibe = vi.hoisted(() => ({ interpret: vi.fn() }));
vi.mock('../lib/vibeInterpreter', () => ({ interpretVibe: vibe.interpret }));

const api = () => supertest(app);
let owner: TestUser;
let friend: TestUser;
let stranger: TestUser;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  mailer.invite.mockClear();
  vibe.interpret.mockReset();
  spotify.search.mockReset();
  owner = await signup({ name: 'Olivia Owner' });
  friend = await signup({ name: 'Fran Friend' });
  stranger = await signup({ name: 'Sam Stranger' });
});

describe('inviting collaborators', () => {
  it('adds a registered user straight away, and they then see the trip', async () => {
    const trip = await createTrip(owner);
    const res = await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: friend.email.toUpperCase() });
    expect(res.status).toBe(200);
    expect(res.body.collaborators.map((c: { _id: string }) => c._id)).toEqual([friend.id]);
    const list = await api().get('/api/trips').set(bearer(friend));
    expect(list.body).toHaveLength(1);
  });

  it('records an invite for an unregistered email and sends the invitation email', async () => {
    const trip = await createTrip(owner);
    const res = await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'New.Person@Example.com' });
    expect(res.status).toBe(200);
    expect(res.body.pendingCollaborators.map((p: { email: string }) => p.email)).toEqual(['new.person@example.com']);
    expect(mailer.invite).toHaveBeenCalledWith('new.person@example.com', 'Olivia Owner', 'Paris Getaway');
  });

  it('does not duplicate a pending invite when invited twice', async () => {
    const trip = await createTrip(owner);
    await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'new@example.com' });
    const again = await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'new@example.com' });
    expect(again.body.pendingCollaborators).toHaveLength(1);
  });

  it('still succeeds when the invitation email fails to send', async () => {
    mailer.invite.mockRejectedValueOnce(new Error('resend down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const trip = await createTrip(owner);
    const res = await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'new@example.com' });
    expect(res.status).toBe(200);
  });

  it('rejects inviting the owner or an existing collaborator', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, friend);
    expect((await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: owner.email })).status).toBe(400);
    expect((await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: friend.email })).status).toBe(400);
  });

  it('only lets the owner invite or remove people', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, friend);
    expect((await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(friend)).send({ email: stranger.email })).status).toBe(404);
    expect((await api().delete(`/api/trips/${trip._id}/collaborators/${friend.id}`).set(bearer(friend))).status).toBe(404);
  });

  it('validates the email', async () => {
    const trip = await createTrip(owner);
    expect((await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'nope' })).status).toBe(400);
  });

  it('removes a collaborator, who then loses access', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, friend);
    const res = await api().delete(`/api/trips/${trip._id}/collaborators/${friend.id}`).set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body.collaborators).toHaveLength(0);
    expect((await api().get(`/api/trips/${trip._id}`).set(bearer(friend))).status).toBe(404);
    expect((await api().delete(`/api/trips/${trip._id}/collaborators/${friend.id}`).set(bearer(owner))).status).toBe(404);
  });

  it('cancels a pending invite, including one with special characters in the email', async () => {
    const trip = await createTrip(owner);
    await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'a+b@example.com' });
    const res = await api().delete(`/api/trips/${trip._id}/pending-collaborators/${encodeURIComponent('a+b@example.com')}`).set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body.pendingCollaborators).toHaveLength(0);
  });

  it('rate-limits invitations to 20 per 15 minutes per user', async () => {
    const trip = await createTrip(owner);
    let last = 0;
    for (let i = 0; i < 21; i++) {
      last = (await api().post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: `p${i}@example.com` })).status;
    }
    expect(last).toBe(429);
  });
});

describe('completing a trip', () => {
  it('awards each member one badge, once, however often completion is toggled', async () => {
    const trip = await createTrip(owner, { title: 'Italy', destination: 'Rome, Italy' });
    await addCollaborator(owner, trip._id, friend);
    const complete = (v: boolean) => api().put(`/api/trips/${trip._id}/complete`).set(bearer(owner)).send({ isCompleted: v });

    expect((await complete(true)).body.isCompleted).toBe(true);
    await complete(false);
    await complete(true);

    for (const u of [owner, friend]) {
      const doc = await User.findById(u.id);
      expect(doc?.badges).toHaveLength(1);
      expect(doc?.badges[0]).toMatchObject({ destination: 'Italy', countryCode: 'IT', source: 'auto' });
    }
    expect((await User.findById(stranger.id))?.badges).toHaveLength(0);
  });

  it('leaves the country code off when the destination country is not recognised', async () => {
    const trip = await createTrip(owner, { destination: 'Atlantis' });
    await api().put(`/api/trips/${trip._id}/complete`).set(bearer(owner)).send({ isCompleted: true });
    expect((await User.findById(owner.id))?.badges[0].countryCode).toBeUndefined();
  });

  it('requires a boolean', async () => {
    const trip = await createTrip(owner);
    expect((await api().put(`/api/trips/${trip._id}/complete`).set(bearer(owner)).send({ isCompleted: 'yes' })).status).toBe(400);
  });
});

describe('trip log: photos and ratings', () => {
  it('accepts only photos uploaded through Voyage\'s Cloudinary account', async () => {
    const trip = await createTrip(owner);
    const bad = await api().post(`/api/trips/${trip._id}/log/photos`).set(bearer(owner)).send({ url: 'https://evil.example/x.jpg' });
    expect(bad.status).toBe(400);
    const ok = await api().post(`/api/trips/${trip._id}/log/photos`).set(bearer(owner)).send({ url: CLOUDINARY_URL, day: 2, caption: 'Sunset' });
    expect(ok.status).toBe(201);
    expect(ok.body.log.photos[0]).toMatchObject({ url: CLOUDINARY_URL, day: 2, caption: 'Sunset', uploadedBy: owner.id });
  });

  it('removes a photo, and 404s for an unknown one', async () => {
    const trip = await createTrip(owner);
    const added = await api().post(`/api/trips/${trip._id}/log/photos`).set(bearer(owner)).send({ url: CLOUDINARY_URL });
    const photoId = added.body.log.photos[0]._id;
    expect((await api().delete(`/api/trips/${trip._id}/log/photos/${photoId}`).set(bearer(owner))).body.log.photos).toHaveLength(0);
    expect((await api().delete(`/api/trips/${trip._id}/log/photos/${photoId}`).set(bearer(owner))).status).toBe(404);
  });

  it('caps a trip at 200 log photos', async () => {
    const trip = await createTrip(owner);
    await Trip.updateOne({ _id: trip._id }, { $set: { 'log.photos': Array.from({ length: 200 }, () => ({ url: CLOUDINARY_URL })) } });
    const res = await api().post(`/api/trips/${trip._id}/log/photos`).set(bearer(owner)).send({ url: CLOUDINARY_URL });
    expect(res.status).toBe(400);
  });

  it('records one rating per person per item and updates it on re-rate', async () => {
    const trip = await createTrip(owner);
    await addCollaborator(owner, trip._id, friend);
    const itemId = (await addItem(owner, trip._id)).items[0]._id;
    const rate = (u: TestUser, rating: number) => api().put(`/api/trips/${trip._id}/log/items/${itemId}/rating`).set(bearer(u)).send({ rating });

    await rate(owner, 5);
    await rate(friend, 3);
    const res = await rate(owner, 4);
    const ratings = res.body.log.ratings.map((r: { userId: string; rating: number }) => [r.userId, r.rating]);
    expect(ratings).toEqual([[owner.id, 4], [friend.id, 3]]);
  });

  it.each([0, 6, 2.5, '5'])('rejects a rating of %s', async (rating) => {
    const trip = await createTrip(owner);
    const itemId = (await addItem(owner, trip._id)).items[0]._id;
    expect((await api().put(`/api/trips/${trip._id}/log/items/${itemId}/rating`).set(bearer(owner)).send({ rating })).status).toBe(400);
  });

  it('answers 400 for a malformed item id instead of crashing', async () => {
    const trip = await createTrip(owner);
    expect((await api().put(`/api/trips/${trip._id}/log/items/zzz/rating`).set(bearer(owner)).send({ rating: 4 })).status).toBe(400);
  });

  it('refuses to rate an item that is not in the trip, so ratings cannot pile up unbounded', async () => {
    const trip = await createTrip(owner);
    const res = await api().put(`/api/trips/${trip._id}/log/items/507f1f77bcf86cd799439011/rating`).set(bearer(owner)).send({ rating: 4 });
    expect(res.status).toBe(404);
    expect((await Trip.findById(trip._id))?.log.ratings).toHaveLength(0);
  });
});

describe('sharing', () => {
  it('serves the public share view without a login, exposing only what the page shows', async () => {
    const trip = await createTrip(owner, { description: 'Spring trip' });
    await addCollaborator(owner, trip._id, friend);
    await addItem(owner, trip._id, { title: 'Louvre' });
    await api().put(`/api/trips/${trip._id}/budget`).set(bearer(owner)).send({ budget: 1234 });
    await api().post(`/api/trips/${trip._id}/hotels`).set(bearer(owner)).send({
      name: 'Hotel X', type: 'hotel', location: 'Paris', checkIn: '2026-06-01', checkOut: '2026-06-05', pricePerNight: 100, guests: 2, confirmationNumber: 'SECRET123',
    });

    const res = await api().get(`/api/public/trips/${trip.shareToken}`);
    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Paris Getaway');
    expect(res.body.items).toHaveLength(1);
    expect(Object.keys(res.body).sort()).toEqual(
      ['_id', 'collaborators', 'description', 'destination', 'destinationLat', 'destinationLng', 'endDate', 'groups', 'isPublic', 'items', 'owner', 'shareToken', 'startDate', 'title']
        .filter((k) => k in res.body).sort(),
    );
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/SECRET123|budget|expenses|hotels|flights|payments|@example\.com/);
  });

  it('404s for an unknown share token', async () => {
    expect((await api().get('/api/public/trips/deadbeef')).status).toBe(404);
  });

  it('lets an anonymous guest add a Cloudinary photo via the share token, and rejects other URLs', async () => {
    const trip = await createTrip(owner);
    expect((await api().post(`/api/public/${trip.shareToken}/photos`).send({ url: CLOUDINARY_URL, caption: 'Hi' })).status).toBe(201);
    expect((await api().post(`/api/public/${trip.shareToken}/photos`).send({ url: 'https://evil.example/x.jpg' })).status).toBe(400);
    expect((await api().post('/api/public/nosuchtoken/photos').send({ url: CLOUDINARY_URL })).status).toBe(404);
    expect((await Trip.findById(trip._id))?.log.photos).toHaveLength(1);
  });

  it('toggles the public flag for the owner only, and lists only public trips in Discover', async () => {
    const trip = await createTrip(owner, { title: 'Open trip', destination: 'Lisbon, Portugal' });
    await createTrip(owner, { title: 'Closed trip', destination: 'Lisbon, Portugal' });
    await addCollaborator(owner, trip._id, friend);

    expect((await api().patch(`/api/trips/${trip._id}/public`).set(bearer(friend))).status).toBe(400);
    const on = await api().patch(`/api/trips/${trip._id}/public`).set(bearer(owner));
    expect(on.body.isPublic).toBe(true);

    const list = await api().get('/api/trips/public');
    expect(list.status).toBe(200);
    expect(list.body.map((t: { title: string }) => t.title)).toEqual(['Open trip']);

    const off = await api().patch(`/api/trips/${trip._id}/public`).set(bearer(owner));
    expect(off.body.isPublic).toBe(false);
    expect((await api().get('/api/trips/public')).body).toHaveLength(0);
  });

  it('filters Discover by destination and treats regex characters literally', async () => {
    const a = await createTrip(owner, { destination: 'Lisbon, Portugal' });
    const b = await createTrip(owner, { destination: 'Kyoto, Japan' });
    await Trip.updateMany({ _id: { $in: [a._id, b._id] } }, { isPublic: true });
    expect((await api().get('/api/trips/public').query({ destination: 'lisb' })).body).toHaveLength(1);
    expect((await api().get('/api/trips/public').query({ destination: '.*' })).body).toHaveLength(0);
    expect((await api().get('/api/trips/public').query({ destination: '(' })).status).toBe(200);
  });

  it('never returns more than 100 trips in one Discover response', async () => {
    const docs = Array.from({ length: 105 }, (_, i) => ({
      owner: owner.id, title: `T${i}`, destination: 'Somewhere', startDate: new Date('2026-06-01'), endDate: new Date('2026-06-02'), isPublic: true,
    }));
    await Trip.insertMany(docs);
    expect((await api().get('/api/trips/public')).body).toHaveLength(100);
  });
});

describe('calendar export', () => {
  it('downloads an .ics named after the trip', async () => {
    const trip = await createTrip(owner, { title: 'Paris: "Spring" Trip!' });
    await addItem(owner, trip._id, { title: 'Louvre', startTime: '09:00' });
    const res = await api().get(`/api/trips/${trip._id}/calendar/export`).set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/calendar/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="Paris-Spring-Trip.ics"');
    expect(res.text).toContain('SUMMARY:Louvre');
    expect(res.text).toContain('DTSTART:20260601T090000');
  });

  it('is private to the trip\'s members', async () => {
    const trip = await createTrip(owner);
    expect((await api().get(`/api/trips/${trip._id}/calendar/export`).set(bearer(stranger))).status).toBe(404);
  });
});

describe('playlist', () => {
  const track = { spotifyId: 'sp1', title: 'Song', artist: 'Artist', albumArt: 'https://img.example/a.jpg' };

  it('adds tracks once, remembers who added them, and removes them', async () => {
    const trip = await createTrip(owner);
    const added = await api().post(`/api/trips/${trip._id}/playlist`).set(bearer(owner)).send(track);
    expect(added.status).toBe(201);
    expect(added.body.playlist[0]).toMatchObject({ spotifyId: 'sp1', addedBy: owner.id });
    expect((await api().post(`/api/trips/${trip._id}/playlist`).set(bearer(owner)).send(track)).status).toBe(409);

    const removed = await api().delete(`/api/trips/${trip._id}/playlist/${added.body.playlist[0]._id}`).set(bearer(owner));
    expect(removed.body.playlist).toHaveLength(0);
    expect((await api().delete(`/api/trips/${trip._id}/playlist/${added.body.playlist[0]._id}`).set(bearer(owner))).status).toBe(404);
  });

  it('caps a playlist so a trip cannot grow without bound', async () => {
    const trip = await createTrip(owner);
    await Trip.updateOne({ _id: trip._id }, { $set: { playlist: Array.from({ length: 200 }, (_, i) => ({ spotifyId: `s${i}`, title: 't', artist: 'a', addedBy: owner.id })) } });
    const res = await api().post(`/api/trips/${trip._id}/playlist`).set(bearer(owner)).send(track);
    expect(res.status).toBe(400);
  });

  it('searches Spotify and shapes the results', async () => {
    spotify.search.mockResolvedValue([{ id: 'x', name: 'N', artists: [{ name: 'A' }, { name: 'B' }], album: { images: [{ url: 'u' }] } }]);
    const trip = await createTrip(owner);
    const res = await api().get(`/api/trips/${trip._id}/playlist/search`).set(bearer(owner)).query({ q: 'abba' });
    expect(res.body).toEqual([{ spotifyId: 'x', title: 'N', artist: 'A, B', albumArt: 'u' }]);
    expect((await api().get(`/api/trips/${trip._id}/playlist/search`).set(bearer(owner))).status).toBe(400);
  });

  it('suggests songs from a vibe, tolerating individual search failures, and spends AI quota', async () => {
    vibe.interpret.mockResolvedValue([{ title: 'A', artist: 'a' }, { title: 'B', artist: 'b' }]);
    spotify.search
      .mockResolvedValueOnce([{ id: '1', name: 'A', artists: [{ name: 'a' }], album: { images: [] } }])
      .mockRejectedValueOnce(new Error('spotify down'));
    const trip = await createTrip(owner);
    const res = await api().get(`/api/trips/${trip._id}/playlist/recommend`).set(bearer(owner)).query({ vibes: 'sunny' });
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([{ spotifyId: '1', title: 'A', artist: 'a', albumArt: undefined }]);
    expect((await User.findById(owner.id))?.aiUsage.count).toBe(1);
  });

  it('refuses vibe suggestions once the daily AI quota is used up', async () => {
    await User.updateOne({ _id: owner.id }, { 'aiUsage.count': 5 });
    const trip = await createTrip(owner);
    const res = await api().get(`/api/trips/${trip._id}/playlist/recommend`).set(bearer(owner)).query({ vibes: 'sunny' });
    expect(res.status).toBe(429);
    expect(vibe.interpret).not.toHaveBeenCalled();
  });

  it('builds a Spotify export link whose signed state carries the trip, user and native flag', async () => {
    const trip = await createTrip(owner);
    const web = await api().get(`/api/trips/${trip._id}/playlist/export`).set(bearer(owner));
    const native = await api().get(`/api/trips/${trip._id}/playlist/export`).set(bearer(owner)).query({ native: '1' });
    const stateOf = (url: string) => jwt.verify(new URL(url).searchParams.get('state')!, env.jwtSecret) as Record<string, unknown>;

    expect(new URL(web.body.url).origin).toBe('https://accounts.spotify.com');
    expect(stateOf(web.body.url)).toMatchObject({ tripId: trip._id, userId: owner.id, native: false });
    expect(stateOf(native.body.url)).toMatchObject({ native: true });
    expect(new URL(web.body.url).searchParams.get('redirect_uri')).toMatch(/\/api\/spotify\/callback$/);
  });
});
