import request from 'supertest';
import { createApp } from '../app';

/** One app per test file; limiters off so tests can create many users from one address. */
export const app = createApp({ disableRateLimit: true, quiet: true });

export interface TestUser {
  id: string;
  email: string;
  name: string;
  token: string;
}

let counter = 0;

export async function signup(overrides: Partial<{ email: string; name: string; password: string }> = {}): Promise<TestUser> {
  counter += 1;
  const email = (overrides.email ?? `user${counter}-${Date.now()}@example.com`).toLowerCase();
  const name = overrides.name ?? `Test User ${counter}`;
  const res = await request(app)
    .post('/api/auth/register')
    .send({ email, name, password: overrides.password ?? 'password123' });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.user.id, email, name, token: res.body.token };
}

export const bearer = (u: { token: string }) => ({ Authorization: `Bearer ${u.token}` });

export const tripBody = (overrides: Record<string, unknown> = {}) => ({
  title: 'Paris Getaway',
  destination: 'Paris, France',
  startDate: '2026-06-01',
  endDate: '2026-06-05',
  ...overrides,
});

export async function createTrip(user: TestUser, overrides: Record<string, unknown> = {}) {
  const res = await request(app).post('/api/trips').set(bearer(user)).send(tripBody(overrides));
  if (res.status !== 201) throw new Error(`createTrip failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { _id: string; shareToken: string; [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export async function addItem(user: TestUser, tripId: string, overrides: Record<string, unknown> = {}) {
  const res = await request(app)
    .post(`/api/trips/${tripId}/items`)
    .set(bearer(user))
    .send({ day: 1, title: 'Eiffel Tower', ...overrides });
  if (res.status !== 201) throw new Error(`addItem failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** Makes `invitee` a collaborator on `tripId` (owner invites by email). */
export async function addCollaborator(owner: TestUser, tripId: string, invitee: TestUser) {
  const res = await request(app)
    .post(`/api/trips/${tripId}/collaborators`)
    .set(bearer(owner))
    .send({ email: invitee.email });
  if (res.status !== 200) throw new Error(`addCollaborator failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

export const CLOUDINARY_URL = 'https://res.cloudinary.com/dge3aejes/image/upload/v1/test/photo.jpg';
