import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { env } from '../config/env';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { app, bearer, signup, type TestUser } from '../test/helpers';

const stripe = vi.hoisted(() => ({
  checkoutCreate: vi.fn(),
  portalCreate: vi.fn(),
  constructEvent: vi.fn(),
}));
vi.mock('../lib/stripe', () => ({
  getStripe: () => ({
    checkout: { sessions: { create: stripe.checkoutCreate } },
    billingPortal: { sessions: { create: stripe.portalCreate } },
    webhooks: { constructEvent: stripe.constructEvent },
  }),
}));

const api = () => supertest(app);
let user: TestUser;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  stripe.checkoutCreate.mockReset().mockResolvedValue({ url: 'https://checkout.stripe.test/session' });
  stripe.portalCreate.mockReset().mockResolvedValue({ url: 'https://billing.stripe.test/portal' });
  stripe.constructEvent.mockReset();
  env.stripePricePro = 'price_pro';
  env.stripeWebhookSecret = 'whsec_dummy';
  user = await signup({ email: 'buyer@example.com' });
});

describe('GET /api/billing/status', () => {
  it('reports the free plan, usage and the tier table', async () => {
    const res = await api().get('/api/billing/status').set(bearer(user));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ plan: 'free', used: 0, aiRequestsPerDay: 5, remaining: 5, maxTrips: 3, hasSubscription: false });
    expect(res.body.tierConfig.pro).toMatchObject({ aiRequestsPerDay: 100, price: 9.99 });
  });

  it('needs a sign-in', async () => {
    expect((await api().get('/api/billing/status')).status).toBe(401);
  });
});

describe('POST /api/billing/checkout', () => {
  it('opens a subscription checkout for the chosen plan with web return URLs', async () => {
    const res = await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'pro' });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://checkout.stripe.test/session');
    expect(stripe.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'subscription',
        customer_email: 'buyer@example.com',
        line_items: [{ price: 'price_pro', quantity: 1 }],
        success_url: 'https://voyagetravel.app/subscription?success=1',
        cancel_url: 'https://voyagetravel.app/subscription',
        metadata: { userId: user.id, tier: 'pro' },
      }),
    );
  });

  it('sends the native app through the https /app-return page, which Stripe requires', async () => {
    await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'pro', native: true });
    const args = stripe.checkoutCreate.mock.calls[0][0];
    expect(args.success_url).toBe('https://voyagetravel.app/app-return?to=%2Fsubscription%3Fsuccess%3D1');
    expect(args.cancel_url).toBe('https://voyagetravel.app/app-return?to=%2Fsubscription');
  });

  it('reuses the Stripe customer when there is one', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.stripeCustomerId': 'cus_123' });
    await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'pro' });
    const args = stripe.checkoutCreate.mock.calls[0][0];
    expect(args.customer).toBe('cus_123');
    expect(args.customer_email).toBeUndefined();
  });

  it('blocks a second subscription and points to the billing portal', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.stripeSubscriptionId': 'sub_1' });
    const res = await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'pro' });
    expect(res.status).toBe(409);
    expect(stripe.checkoutCreate).not.toHaveBeenCalled();
  });

  it('rejects unknown tiers, including "free"', async () => {
    expect((await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'free' })).status).toBe(400);
    expect((await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'platinum' })).status).toBe(400);
    expect((await api().post('/api/billing/checkout').set(bearer(user)).send({})).status).toBe(400);
  });

  it('answers 503 when the plan\'s Stripe price is not configured', async () => {
    env.stripePricePro = '';
    expect((await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'pro' })).status).toBe(503);
  });
});

describe('POST /api/billing/portal', () => {
  it('needs an existing Stripe customer', async () => {
    expect((await api().post('/api/billing/portal').set(bearer(user)).send({})).status).toBe(400);
  });

  it('opens the portal and returns to the right place for web and native', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.stripeCustomerId': 'cus_123' });
    const web = await api().post('/api/billing/portal').set(bearer(user)).send({});
    expect(web.body.url).toBe('https://billing.stripe.test/portal');
    expect(stripe.portalCreate).toHaveBeenLastCalledWith({ customer: 'cus_123', return_url: 'https://voyagetravel.app/subscription' });
    await api().post('/api/billing/portal').set(bearer(user)).send({ native: true });
    expect(stripe.portalCreate).toHaveBeenLastCalledWith({
      customer: 'cus_123',
      return_url: 'https://voyagetravel.app/app-return?to=%2Fsubscription',
    });
  });
});

describe('POST /api/billing/webhook', () => {
  const send = (event: object, signature: string | undefined = 'sig') => {
    stripe.constructEvent.mockReturnValue(event);
    const req = api().post('/api/billing/webhook').set('Content-Type', 'application/json');
    if (signature) req.set('Stripe-Signature', signature);
    return req.send(JSON.stringify(event));
  };

  it('hands Stripe the raw, unparsed body so the signature can verify', async () => {
    await send({ type: 'something.else', data: { object: {} } });
    const [body, sig, secret] = stripe.constructEvent.mock.calls[0];
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(sig).toBe('sig');
    expect(secret).toBe('whsec_dummy');
  });

  it('rejects an event whose signature does not verify', async () => {
    stripe.constructEvent.mockImplementation(() => { throw new Error('bad signature'); });
    const res = await api().post('/api/billing/webhook').set('Content-Type', 'application/json').send('{}');
    expect(res.status).toBe(400);
  });

  it('refuses everything when no webhook secret is configured', async () => {
    env.stripeWebhookSecret = '';
    expect((await send({ type: 'x', data: { object: {} } })).status).toBe(400);
  });

  it('upgrades the plan when checkout completes', async () => {
    const res = await send({
      type: 'checkout.session.completed',
      data: { object: { metadata: { userId: user.id, tier: 'pro' }, customer: 'cus_9', subscription: 'sub_9' } },
    });
    expect(res.status).toBe(200);
    const doc = await User.findById(user.id);
    expect(doc?.aiUsage).toMatchObject({ plan: 'pro', stripeCustomerId: 'cus_9', stripeSubscriptionId: 'sub_9' });
    const status = await api().get('/api/billing/status').set(bearer(user));
    expect(status.body).toMatchObject({ plan: 'pro', aiRequestsPerDay: 100, maxTrips: -1, hasSubscription: true });
  });

  it('ignores a checkout event with no user metadata', async () => {
    const res = await send({ type: 'checkout.session.completed', data: { object: { customer: 'cus_9', subscription: 'sub_9' } } });
    expect(res.status).toBe(200);
    expect((await User.findById(user.id))?.aiUsage.plan).toBe('free');
  });

  it('follows a plan change made in the portal, matched by price id', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.plan': 'explorer', 'aiUsage.stripeSubscriptionId': 'sub_9' });
    await send({ type: 'customer.subscription.updated', data: { object: { id: 'sub_9', items: { data: [{ price: { id: 'price_globetrotter' } }] } } } });
    expect((await User.findById(user.id))?.aiUsage.plan).toBe('globetrotter');
  });

  it('leaves the plan alone when the updated subscription has an unknown price', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.plan': 'pro', 'aiUsage.stripeSubscriptionId': 'sub_9' });
    await send({ type: 'customer.subscription.updated', data: { object: { id: 'sub_9', items: { data: [{ price: { id: 'price_mystery' } }] } } } });
    expect((await User.findById(user.id))?.aiUsage.plan).toBe('pro');
  });

  it('drops to free and forgets the subscription on cancellation, so a new one can be bought', async () => {
    await User.updateOne({ _id: user.id }, { 'aiUsage.plan': 'pro', 'aiUsage.stripeSubscriptionId': 'sub_9', 'aiUsage.stripeCustomerId': 'cus_9' });
    await send({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_9' } } });
    const doc = await User.findById(user.id);
    expect(doc?.aiUsage.plan).toBe('free');
    expect(doc?.aiUsage.stripeSubscriptionId).toBeUndefined();
    expect(doc?.aiUsage.stripeCustomerId).toBe('cus_9');
    expect((await api().post('/api/billing/checkout').set(bearer(user)).send({ tier: 'pro' })).status).toBe(200);
  });

  it('acknowledges event types it does not handle', async () => {
    expect((await send({ type: 'invoice.paid', data: { object: {} } })).status).toBe(200);
  });
});
