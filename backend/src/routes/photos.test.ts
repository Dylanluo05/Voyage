import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { env } from '../config/env';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, signup, type TestUser } from '../test/helpers';

const api = () => supertest(app);
let user: TestUser;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  user = await signup();
  env.pexelsApiKey = 'pexels-key';
});
afterEach(() => {
  vi.unstubAllGlobals();
  env.pexelsApiKey = '';
});

describe('GET /api/photos/search', () => {
  it('needs a sign-in and a query', async () => {
    expect((await api().get('/api/photos/search').query({ q: 'paris' })).status).toBe(401);
    expect((await api().get('/api/photos/search').set(bearer(user))).status).toBe(400);
    expect((await api().get('/api/photos/search').set(bearer(user)).query({ q: '   ' })).status).toBe(400);
  });

  it('returns stock photo URLs from Pexels, asking for landscape images and encoding the query', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ photos: [{ src: { large: 'https://p/1.jpg' } }, { src: { large: 'https://p/2.jpg' } }] }) }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await api().get('/api/photos/search').set(bearer(user)).query({ q: 'café & bar' });
    expect(res.body).toEqual({ urls: ['https://p/1.jpg', 'https://p/2.jpg'] });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toContain('query=caf%C3%A9%20%26%20bar');
    expect(url).toContain('orientation=landscape');
    expect(init.headers.Authorization).toBe('pexels-key');
  });

  it('answers 502 when Pexels fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429 })));
    expect((await api().get('/api/photos/search').set(bearer(user)).query({ q: 'paris' })).status).toBe(502);
  });
});
