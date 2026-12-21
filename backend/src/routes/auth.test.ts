import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import supertest from 'supertest';
import { env } from '../config/env';
import { PasswordReset } from '../models/PasswordReset';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, createTrip, signup } from '../test/helpers';

const mail = vi.hoisted(() => ({
  otps: [] as { to: string; code: string; purpose: string }[],
  resets: [] as { to: string; token: string }[],
}));
vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(async (to: string, code: string, purpose: string) => void mail.otps.push({ to, code, purpose })),
  sendPasswordResetEmail: vi.fn(async (to: string, token: string) => void mail.resets.push({ to, token })),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(async () => undefined),
}));
const google = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('google-auth-library', () => ({
  OAuth2Client: class {
    setCredentials() {}
    request = google.request;
  },
}));

const post = (path: string, body: object) => supertest(app).post(path).send(body);

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  mail.otps.length = 0;
  mail.resets.length = 0;
  google.request.mockReset();
  env.requireEmailOtp = false;
});

describe('POST /api/auth/register', () => {
  it('creates an account and returns a usable token, without leaking the password hash', async () => {
    const res = await post('/api/auth/register', { email: 'New@Example.com', password: 'password123', name: 'New User' });
    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({ id: expect.any(String), email: 'new@example.com', name: 'New User', isAdmin: false });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    const me = await supertest(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
  });

  it('stores a hash, never the password', async () => {
    await post('/api/auth/register', { email: 'a@example.com', password: 'password123', name: 'A' });
    const user = await User.findOne({ email: 'a@example.com' });
    expect(user?.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(user?.emailVerified).toBe(false);
  });

  it('rejects a duplicate email, ignoring case', async () => {
    await post('/api/auth/register', { email: 'dup@example.com', password: 'password123', name: 'A' });
    const res = await post('/api/auth/register', { email: 'DUP@example.com', password: 'password123', name: 'B' });
    expect(res.status).toBe(409);
  });

  it.each([
    ['a bad email', { email: 'nope', password: 'password123', name: 'A' }],
    ['a short password', { email: 'a@example.com', password: 'short', name: 'A' }],
    ['a missing name', { email: 'a@example.com', password: 'password123' }],
    ['an empty name', { email: 'a@example.com', password: 'password123', name: '' }],
    ['an empty body', {}],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await post('/api/auth/register', body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
  });

  it('marks the configured admin email as admin regardless of how it was typed', async () => {
    const res = await post('/api/auth/register', { email: 'ADMIN@example.com', password: 'password123', name: 'Boss' });
    expect(res.body.user.isAdmin).toBe(true);
  });

  it('does not attach pending trip invites to an unverified signup', async () => {
    const owner = await signup();
    const trip = await createTrip(owner);
    await supertest(app).post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'invitee@example.com' });
    const invitee = await signup({ email: 'invitee@example.com' });
    const list = await supertest(app).get('/api/trips').set(bearer(invitee));
    expect(list.body).toHaveLength(0);
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await post('/api/auth/register', { email: 'login@example.com', password: 'password123', name: 'L' });
  });

  it('logs in with the right password, case-insensitively on the email', async () => {
    const res = await post('/api/auth/login', { email: 'LOGIN@example.com', password: 'password123' });
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const wrong = await post('/api/auth/login', { email: 'login@example.com', password: 'wrongpass1' });
    const unknown = await post('/api/auth/login', { email: 'ghost@example.com', password: 'password123' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
  });

  it('tells a Google-only account to use Google sign-in', async () => {
    await User.create({ email: 'g@example.com', name: 'G', googleId: 'gid-1', emailVerified: true });
    const res = await post('/api/auth/login', { email: 'g@example.com', password: 'whatever123' });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/Google/);
  });

  it('requires both fields', async () => {
    expect((await post('/api/auth/login', { email: 'login@example.com' })).status).toBe(400);
  });
});

describe('GET /api/auth/me and token handling', () => {
  it('rejects a missing, malformed or wrongly signed token with 401', async () => {
    expect((await supertest(app).get('/api/auth/me')).status).toBe(401);
    expect((await supertest(app).get('/api/auth/me').set('Authorization', 'Token abc')).status).toBe(401);
    expect((await supertest(app).get('/api/auth/me').set('Authorization', 'Bearer garbage')).status).toBe(401);
    const forged = jwt.sign({ sub: '507f1f77bcf86cd799439011', email: 'x@example.com' }, 'a-different-secret-a-different-secret!!');
    expect((await supertest(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
  });

  it('rejects an expired token with 401', async () => {
    const expired = jwt.sign({ sub: '507f1f77bcf86cd799439011', email: 'x@example.com' }, env.jwtSecret, { expiresIn: -10 });
    const res = await supertest(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/expired/i);
  });

  it('returns 404 (not 401) for a valid token whose account was deleted, which the app uses to sign out', async () => {
    const user = await signup();
    await User.deleteOne({ _id: user.id });
    const res = await supertest(app).get('/api/auth/me').set(bearer(user));
    expect(res.status).toBe(404);
  });
});

describe('email OTP mode (REQUIRE_EMAIL_OTP=true)', () => {
  beforeEach(() => {
    env.requireEmailOtp = true;
  });

  it('registers only after the emailed code is verified', async () => {
    const reg = await post('/api/auth/register', { email: 'otp@example.com', password: 'password123', name: 'Otp' });
    expect(reg.status).toBe(200);
    expect(reg.body).toEqual({ pending: true, email: 'otp@example.com' });
    expect(await User.countDocuments()).toBe(0);
    expect(mail.otps).toHaveLength(1);

    const verify = await post('/api/auth/verify-otp', { email: 'otp@example.com', code: mail.otps[0].code, purpose: 'register' });
    expect(verify.status).toBe(200);
    expect(verify.body.token).toEqual(expect.any(String));
    const user = await User.findOne({ email: 'otp@example.com' });
    expect(user?.emailVerified).toBe(true);
  });

  it('rejects a wrong code, then accepts the right one', async () => {
    await post('/api/auth/register', { email: 'otp@example.com', password: 'password123', name: 'Otp' });
    const wrong = mail.otps[0].code === '000000' ? '111111' : '000000';
    const bad = await post('/api/auth/verify-otp', { email: 'otp@example.com', code: wrong, purpose: 'register' });
    expect(bad.status).toBe(401);
    const ok = await post('/api/auth/verify-otp', { email: 'otp@example.com', code: mail.otps[0].code, purpose: 'register' });
    expect(ok.status).toBe(200);
  });

  it('burns a code after it is used', async () => {
    await post('/api/auth/register', { email: 'otp@example.com', password: 'password123', name: 'Otp' });
    const code = mail.otps[0].code;
    await post('/api/auth/verify-otp', { email: 'otp@example.com', code, purpose: 'register' });
    const again = await post('/api/auth/verify-otp', { email: 'otp@example.com', code, purpose: 'register' });
    expect(again.status).toBe(404);
  });

  it('locks a code out after 5 wrong attempts, even if the right code is then supplied', async () => {
    await post('/api/auth/register', { email: 'otp@example.com', password: 'password123', name: 'Otp' });
    const real = mail.otps[0].code;
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect((await post('/api/auth/verify-otp', { email: 'otp@example.com', code: wrong, purpose: 'register' })).status).toBe(401);
    }
    const locked = await post('/api/auth/verify-otp', { email: 'otp@example.com', code: real, purpose: 'register' });
    expect(locked.status).toBe(429);
  });

  it('rejects codes that are not six digits', async () => {
    const res = await post('/api/auth/verify-otp', { email: 'otp@example.com', code: '12ab56', purpose: 'register' });
    expect(res.status).toBe(400);
  });

  it('enforces a 30 second cooldown between code emails', async () => {
    await post('/api/auth/register', { email: 'otp@example.com', password: 'password123', name: 'Otp' });
    const again = await post('/api/auth/resend-otp', { email: 'otp@example.com', purpose: 'register' });
    expect(again.status).toBe(429);
    expect(mail.otps).toHaveLength(1);
  });

  it('refuses to resend when no code is pending', async () => {
    const res = await post('/api/auth/resend-otp', { email: 'nobody@example.com', purpose: 'login' });
    expect(res.status).toBe(404);
  });

  it('requires a code for login too, and a login code cannot complete a registration', async () => {
    env.requireEmailOtp = false;
    await post('/api/auth/register', { email: 'both@example.com', password: 'password123', name: 'B' });
    env.requireEmailOtp = true;

    const login = await post('/api/auth/login', { email: 'both@example.com', password: 'password123' });
    expect(login.body).toEqual({ pending: true, email: 'both@example.com' });
    const code = mail.otps[0].code;
    const wrongPurpose = await post('/api/auth/verify-otp', { email: 'both@example.com', code, purpose: 'register' });
    expect(wrongPurpose.status).toBe(404);
    const ok = await post('/api/auth/verify-otp', { email: 'both@example.com', code, purpose: 'login' });
    expect(ok.status).toBe(200);
  });

  it('links pending trip invites once the address is proven', async () => {
    env.requireEmailOtp = false; // the owner just needs an account; OTP mode applies to the invitee
    const owner = await signup();
    const trip = await createTrip(owner);
    await supertest(app).post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'otp@example.com' });
    env.requireEmailOtp = true;
    await post('/api/auth/register', { email: 'otp@example.com', password: 'password123', name: 'Otp' });
    const verify = await post('/api/auth/verify-otp', { email: 'otp@example.com', code: mail.otps[0].code, purpose: 'register' });
    const list = await supertest(app).get('/api/trips').set('Authorization', `Bearer ${verify.body.token}`);
    expect(list.body.map((t: { _id: string }) => t._id)).toEqual([trip._id]);
  });
});

describe('POST /api/auth/google', () => {
  const profile = (over: object = {}) => ({
    status: 200,
    data: { sub: 'g-123', email: 'Gina@Example.com', email_verified: true, name: 'Gina', ...over },
  });

  it('creates a verified account on first sign-in and signs in again afterwards', async () => {
    google.request.mockResolvedValue(profile());
    const first = await post('/api/auth/google', { accessToken: 'tok' });
    expect(first.status).toBe(200);
    expect(first.body.user.email).toBe('gina@example.com');
    const second = await post('/api/auth/google', { accessToken: 'tok' });
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(await User.countDocuments()).toBe(1);
    expect((await User.findOne())?.emailVerified).toBe(true);
  });

  it('rejects a Google account whose email is unverified', async () => {
    google.request.mockResolvedValue(profile({ email_verified: false }));
    expect((await post('/api/auth/google', { accessToken: 'tok' })).status).toBe(401);
  });

  it('rejects a Google account with no email', async () => {
    google.request.mockResolvedValue(profile({ email: undefined }));
    expect((await post('/api/auth/google', { accessToken: 'tok' })).status).toBe(401);
  });

  it('returns 401, not a server error, when Google rejects the access token', async () => {
    google.request.mockRejectedValue(Object.assign(new Error('Request failed with status code 401'), { status: 401 }));
    const res = await post('/api/auth/google', { accessToken: 'expired' });
    expect(res.status).toBe(401);
  });

  it('requires an access token in the body', async () => {
    expect((await post('/api/auth/google', {})).status).toBe(400);
  });

  it('takes over an unverified password account: the password stops working', async () => {
    await post('/api/auth/register', { email: 'gina@example.com', password: 'squatter-pass1', name: 'Squatter' });
    google.request.mockResolvedValue(profile());
    const res = await post('/api/auth/google', { accessToken: 'tok' });
    expect(res.status).toBe(200);
    const login = await post('/api/auth/login', { email: 'gina@example.com', password: 'squatter-pass1' });
    expect(login.status).toBe(401);
  });

  it('keeps the password of an already-verified account when Google is linked', async () => {
    await User.create({
      email: 'gina@example.com',
      name: 'Gina',
      passwordHash: await (await import('../models/User')).hashPassword('realpass123'),
      emailVerified: true,
    });
    google.request.mockResolvedValue(profile());
    await post('/api/auth/google', { accessToken: 'tok' });
    const login = await post('/api/auth/login', { email: 'gina@example.com', password: 'realpass123' });
    expect(login.status).toBe(200);
  });

  it('joins a new Google user to the trips they were invited to', async () => {
    const owner = await signup();
    const trip = await createTrip(owner);
    await supertest(app).post(`/api/trips/${trip._id}/collaborators`).set(bearer(owner)).send({ email: 'gina@example.com' });
    google.request.mockResolvedValue(profile());
    const res = await post('/api/auth/google', { accessToken: 'tok' });
    const list = await supertest(app).get('/api/trips').set('Authorization', `Bearer ${res.body.token}`);
    expect(list.body.map((t: { _id: string }) => t._id)).toEqual([trip._id]);
  });
});

describe('password reset', () => {
  it('answers identically whether or not the account exists', async () => {
    await signup({ email: 'real@example.com' });
    const real = await post('/api/auth/forgot-password', { email: 'real@example.com' });
    const ghost = await post('/api/auth/forgot-password', { email: 'ghost@example.com' });
    expect(real.status).toBe(200);
    expect(ghost.status).toBe(200);
    expect(real.body).toEqual(ghost.body);
    expect(mail.resets.map((r) => r.to)).toEqual(['real@example.com']);
  });

  it('does not reveal that an account exists through the resend cooldown', async () => {
    await signup({ email: 'real@example.com' });
    await post('/api/auth/forgot-password', { email: 'real@example.com' });
    const second = await post('/api/auth/forgot-password', { email: 'real@example.com' });
    const ghostTwice = await post('/api/auth/forgot-password', { email: 'ghost@example.com' });
    expect(second.status).toBe(ghostTwice.status);
    expect(second.status).toBe(200);
    // ...and it must not send a second email inside the cooldown.
    expect(mail.resets).toHaveLength(1);
  });

  it('resets the password with the emailed token, signs the user in, and makes the token single-use', async () => {
    await signup({ email: 'real@example.com', password: 'oldpassword1' });
    await post('/api/auth/forgot-password', { email: 'real@example.com' });
    const token = mail.resets[0].token;

    const reset = await post('/api/auth/reset-password', { token, password: 'brandnewpass1' });
    expect(reset.status).toBe(200);
    expect(reset.body.token).toEqual(expect.any(String));
    expect((await post('/api/auth/login', { email: 'real@example.com', password: 'oldpassword1' })).status).toBe(401);
    expect((await post('/api/auth/login', { email: 'real@example.com', password: 'brandnewpass1' })).status).toBe(200);
    expect((await post('/api/auth/reset-password', { token, password: 'anotherpass12' })).status).toBe(400);
  });

  it('rejects an unknown or expired token', async () => {
    expect((await post('/api/auth/reset-password', { token: 'nope', password: 'brandnewpass1' })).status).toBe(400);

    await signup({ email: 'real@example.com' });
    await post('/api/auth/forgot-password', { email: 'real@example.com' });
    await PasswordReset.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await post('/api/auth/reset-password', { token: mail.resets[0].token, password: 'brandnewpass1' })).status).toBe(400);
  });

  it('enforces the minimum password length on reset', async () => {
    expect((await post('/api/auth/reset-password', { token: 'x', password: 'short' })).status).toBe(400);
  });

  it('stores only a hash of the reset token', async () => {
    await signup({ email: 'real@example.com' });
    await post('/api/auth/forgot-password', { email: 'real@example.com' });
    const doc = await PasswordReset.findOne();
    expect(doc?.tokenHash).not.toBe(mail.resets[0].token);
    expect(doc?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
