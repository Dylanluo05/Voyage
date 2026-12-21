import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, disconnectTestDb } from './db';
import { app, signup, bearer } from './helpers';

describe('test harness smoke', () => {
  beforeAll(connectTestDb);
  afterAll(disconnectTestDb);

  it('serves the health check', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('registers a user and reads /me with the token', async () => {
    const user = await signup({ email: 'smoke@example.com' });
    const me = await request(app).get('/api/auth/me').set(bearer(user));
    expect(me.status).toBe(200);
    expect(me.body.email).toBe('smoke@example.com');
  });
});
