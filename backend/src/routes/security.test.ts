import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../app';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, signup } from '../test/helpers';

const api = () => supertest(app);

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(clearDb);

describe('CORS', () => {
  it.each([
    ['the website', 'https://voyagetravel.app'],
    ['the iOS app WebView', 'capacitor://localhost'],
    ['the Android app WebView (Capacitor 6+ default scheme)', 'https://localhost'],
  ])('lets %s call the API', async (_label, origin) => {
    const res = await api().get('/api/health').set('Origin', origin);
    expect(res.headers['access-control-allow-origin']).toBe(origin);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant access to an unknown website', async () => {
    const res = await api().get('/api/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers preflight requests for the app, allowing the Authorization header', async () => {
    const res = await api()
      .options('/api/trips')
      .set('Origin', 'capacitor://localhost')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('capacitor://localhost');
    expect(res.headers['access-control-allow-headers']).toMatch(/authorization/i);
  });

  it('lets the browser read the calendar download\'s filename', async () => {
    const res = await api().get('/api/health').set('Origin', 'https://voyagetravel.app');
    expect(res.headers['access-control-expose-headers']).toMatch(/Content-Disposition/i);
  });
});

describe('hardening', () => {
  it('sets security headers and does not advertise Express', async () => {
    const res = await api().get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('answers unknown routes with a JSON 404', async () => {
    const res = await api().get('/api/definitely/not/a/route');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it('answers malformed JSON with 400 and oversized bodies with 413', async () => {
    const bad = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email": ');
    expect(bad.status).toBe(400);
    const big = await api().post('/api/auth/login').send({ email: 'a@example.com', password: 'x'.repeat(1_100_000) });
    expect(big.status).toBe(413);
  });

  it('does not leak stack traces or internals in error responses', async () => {
    const res = await api().get('/api/trips/not-an-id').set(bearer(await signup()));
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.ts|node_modules|CastError/);
  });
});

describe('rate limiting (limiters on, as in production)', () => {
  const limited = () => createApp({ quiet: true });

  it('stops credential guessing after 20 attempts in a window', async () => {
    const guarded = limited();
    let last = 0;
    for (let i = 0; i < 21; i++) {
      last = (await supertest(guarded).post('/api/auth/login').send({ email: 'x@example.com', password: 'wrong-pass-1' })).status;
    }
    expect(last).toBe(429);
  });

  it('reports the limit in standard headers', async () => {
    const res = await supertest(limited()).post('/api/auth/login').send({ email: 'x@example.com', password: 'wrong-pass-1' });
    expect(res.headers['ratelimit-limit']).toBe('20');
    expect(res.headers['ratelimit-remaining']).toBe('19');
  });

  it('does not count /me against the login budget, since the app calls it on every load', async () => {
    const user = await signup();
    const guarded = limited();
    for (let i = 0; i < 30; i++) {
      expect((await supertest(guarded).get('/api/auth/me').set(bearer(user))).status).toBe(200);
    }
  });

  it('keeps separate budgets for auth and the rest of the API', async () => {
    const guarded = limited();
    for (let i = 0; i < 21; i++) await supertest(guarded).post('/api/auth/login').send({ email: 'x@example.com', password: 'wrong-pass-1' });
    expect((await supertest(guarded).get('/api/health')).status).toBe(200);
    expect((await supertest(guarded).get('/api/public-sidequests')).status).toBe(200);
  });
});
