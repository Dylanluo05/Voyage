import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { PublicSidequest } from '../models/PublicSidequest';
import { Report } from '../models/Report';
import { Trip } from '../models/Trip';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

const api = () => supertest(app);
let admin: TestUser;
let reporter: TestUser;
let author: TestUser;

async function makeQuest() {
  return PublicSidequest.create({
    title: 'Pet a cat', cardSuit: 'hearts', cardRank: 'J', xpReward: 250, official: false, coverImageUrl: 'https://res.cloudinary.com/dge3aejes/c.jpg',
    createdBy: { userId: author.id, userName: author.name },
    completions: [{ userId: author.id, userName: 'Aya', photoUrl: 'https://res.cloudinary.com/dge3aejes/p.jpg', completedAt: new Date(), isPublic: true }],
    comments: [{ userId: author.id, userName: 'Aya', text: 'rude words', createdAt: new Date() }],
  });
}

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  admin = await signup({ email: 'admin@example.com', name: 'Admin' });
  reporter = await signup({ name: 'Rita Reporter' });
  author = await signup({ name: 'Aya Author' });
});

describe('POST /api/reports', () => {
  it('files a report attributed to the reporter', async () => {
    const trip = await createTrip(author);
    const res = await api().post('/api/reports').set(bearer(reporter)).send({ targetType: 'trip', targetId: trip._id, reason: 'Spam' });
    expect(res.status).toBe(201);
    expect(await Report.findOne()).toMatchObject({ targetType: 'trip', reporterName: 'Rita Reporter', status: 'pending', reason: 'Spam' });
  });

  it.each([
    ['an unknown target type', { targetType: 'user', targetId: '507f1f77bcf86cd799439011', reason: 'x' }],
    ['a malformed target id', { targetType: 'trip', targetId: 'nope', reason: 'x' }],
    ['a malformed sub-target id', { targetType: 'sidequestComment', targetId: '507f1f77bcf86cd799439011', subTargetId: 'nope', reason: 'x' }],
    ['no reason', { targetType: 'trip', targetId: '507f1f77bcf86cd799439011', reason: '' }],
    ['a reason over 300 characters', { targetType: 'trip', targetId: '507f1f77bcf86cd799439011', reason: 'x'.repeat(301) }],
    ['a completion report without saying which completion', { targetType: 'sidequestCompletion', targetId: '507f1f77bcf86cd799439011', reason: 'x' }],
    ['a comment report without saying which comment', { targetType: 'sidequestComment', targetId: '507f1f77bcf86cd799439011', reason: 'x' }],
  ])('rejects %s', async (_l, body) => {
    expect((await api().post('/api/reports').set(bearer(reporter)).send(body)).status).toBe(400);
  });

  it('needs a sign-in', async () => {
    expect((await api().post('/api/reports').send({})).status).toBe(401);
  });
});

describe('the admin queue', () => {
  it('is closed to ordinary users and open to admins', async () => {
    expect((await api().get('/api/reports').set(bearer(reporter))).status).toBe(403);
    expect((await api().get('/api/reports')).status).toBe(401);
    expect((await api().get('/api/reports').set(bearer(admin))).status).toBe(200);
    expect((await api().patch('/api/reports/507f1f77bcf86cd799439011').set(bearer(reporter)).send({ status: 'resolved' })).status).toBe(403);
    expect((await api().post('/api/reports/507f1f77bcf86cd799439011/remove-content').set(bearer(reporter))).status).toBe(403);
  });

  it('shows pending reports with a preview of what was reported', async () => {
    const trip = await createTrip(author, { title: 'Bad trip' });
    const quest = await makeQuest();
    const completion = quest.completions[0]._id;
    const comment = quest.comments[0]._id;
    const file = (body: object) => api().post('/api/reports').set(bearer(reporter)).send({ reason: 'x', ...body });
    await file({ targetType: 'trip', targetId: trip._id });
    await file({ targetType: 'sidequest', targetId: quest.id });
    await file({ targetType: 'sidequestCompletion', targetId: quest.id, subTargetId: completion });
    await file({ targetType: 'sidequestComment', targetId: quest.id, subTargetId: comment });

    const res = await api().get('/api/reports').set(bearer(admin));
    const byType = Object.fromEntries(res.body.map((r: { targetType: string; preview: object }) => [r.targetType, r.preview]));
    expect(byType.trip).toMatchObject({ exists: true, summary: expect.stringContaining('Bad trip') });
    expect(byType.sidequest).toMatchObject({ exists: true, summary: 'Pet a cat', imageUrl: expect.stringContaining('cloudinary') });
    expect(byType.sidequestCompletion).toMatchObject({ exists: true, imageUrl: expect.stringContaining('p.jpg') });
    expect(byType.sidequestComment).toMatchObject({ exists: true, summary: expect.stringContaining('rude words') });
  });

  it('marks a preview as gone when the content no longer exists', async () => {
    const trip = await createTrip(author);
    await api().post('/api/reports').set(bearer(reporter)).send({ targetType: 'trip', targetId: trip._id, reason: 'x' });
    await Trip.deleteOne({ _id: trip._id });
    expect((await api().get('/api/reports').set(bearer(admin))).body[0].preview).toEqual({ exists: false });
  });

  it('filters by status, defaulting to pending', async () => {
    const trip = await createTrip(author);
    await api().post('/api/reports').set(bearer(reporter)).send({ targetType: 'trip', targetId: trip._id, reason: 'x' });
    const id = (await Report.findOne())!.id;
    await api().patch(`/api/reports/${id}`).set(bearer(admin)).send({ status: 'dismissed' });
    expect((await api().get('/api/reports').set(bearer(admin))).body).toHaveLength(0);
    expect((await api().get('/api/reports').query({ status: 'dismissed' }).set(bearer(admin))).body).toHaveLength(1);
    expect((await api().get('/api/reports').query({ status: 'bogus' }).set(bearer(admin))).status).toBe(400);
  });

  it('rejects an unknown status update and an unknown report', async () => {
    expect((await api().patch('/api/reports/507f1f77bcf86cd799439011').set(bearer(admin)).send({ status: 'resolved' })).status).toBe(404);
    expect((await api().patch('/api/reports/zzz').set(bearer(admin)).send({ status: 'resolved' })).status).toBe(400);
    expect((await api().patch('/api/reports/507f1f77bcf86cd799439011').set(bearer(admin)).send({ status: 'pending' })).status).toBe(400);
  });
});

describe('removing reported content', () => {
  const file = async (body: object) => {
    await api().post('/api/reports').set(bearer(reporter)).send({ reason: 'x', ...body });
    return (await Report.findOne().sort({ createdAt: -1 }))!.id as string;
  };
  const remove = (id: string) => api().post(`/api/reports/${id}/remove-content`).set(bearer(admin));

  it('deletes a reported trip and resolves the report', async () => {
    const trip = await createTrip(author);
    const res = await remove(await file({ targetType: 'trip', targetId: trip._id }));
    expect(res.body.status).toBe('resolved');
    expect(await Trip.countDocuments()).toBe(0);
  });

  it('deletes a reported quest', async () => {
    const quest = await makeQuest();
    await remove(await file({ targetType: 'sidequest', targetId: quest.id }));
    expect(await PublicSidequest.countDocuments()).toBe(0);
  });

  it('removes just the reported completion or comment, leaving the rest of the quest', async () => {
    const quest = await makeQuest();
    await remove(await file({ targetType: 'sidequestCompletion', targetId: quest.id, subTargetId: quest.completions[0]._id }));
    let q = await PublicSidequest.findById(quest.id);
    expect([q?.completions.length, q?.comments.length]).toEqual([0, 1]);
    await remove(await file({ targetType: 'sidequestComment', targetId: quest.id, subTargetId: quest.comments[0]._id }));
    q = await PublicSidequest.findById(quest.id);
    expect([q?.completions.length, q?.comments.length]).toEqual([0, 0]);
  });

  it('404s for an unknown report', async () => {
    expect((await remove('507f1f77bcf86cd799439011')).status).toBe(404);
  });
});

describe('GET /api/admin/analytics', () => {
  it('is admin-only', async () => {
    expect((await api().get('/api/admin/analytics').set(bearer(reporter))).status).toBe(403);
    expect((await api().get('/api/admin/analytics')).status).toBe(401);
  });

  it('summarises growth, revenue and AI cost', async () => {
    const res = await api().get('/api/admin/analytics').set(bearer(admin));
    expect(res.status).toBe(200);
    expect(res.body.growth).toMatchObject({ totalUsers: 3, newUsers7d: 3, totalTrips: 0 });
    expect(res.body.revenue.planCounts).toEqual({ free: 3, explorer: 0, pro: 0, globetrotter: 0 });
    expect(res.body.revenue.estimatedMRR).toBe(0);
    expect(res.body.aiCost).toMatchObject({ totalCostUsd: 0, byModel: [], byFeature: [] });
    expect(res.body.health).toMatchObject({ pendingReports: 0, aiRequestsToday: 0 });
  });

  it('estimates monthly revenue from the plans people are on', async () => {
    const { User } = await import('../models/User');
    await User.updateOne({ _id: reporter.id }, { 'aiUsage.plan': 'pro' });
    await User.updateOne({ _id: author.id }, { 'aiUsage.plan': 'explorer' });
    const res = await api().get('/api/admin/analytics').set(bearer(admin));
    expect(res.body.revenue.estimatedMRR).toBeCloseTo(9.99 + 4.99, 5);
  });
});
