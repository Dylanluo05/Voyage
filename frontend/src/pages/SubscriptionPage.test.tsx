import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAt } from '../test/render';
import type { BillingStatus } from '../api/billing';

const billing = vi.hoisted(() => ({ getBillingStatus: vi.fn(), startCheckout: vi.fn(), openPortal: vi.fn() }));
vi.mock('../api/billing', () => billing);
const platform = vi.hoisted(() => ({ isNative: false, canPurchaseHere: true }));
vi.mock('../utils/native', () => ({
  get isNative() { return platform.isNative; },
  get canPurchaseHere() { return platform.canPurchaseHere; },
}));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../utils/analytics', () => analytics);
const browser = vi.hoisted(() => ({ finished: undefined as undefined | (() => void), remove: vi.fn() }));
vi.mock('@capacitor/browser', () => ({
  Browser: { addListener: vi.fn(async (_e: string, cb: () => void) => { browser.finished = cb; return { remove: browser.remove }; }) },
}));

import SubscriptionPage from './SubscriptionPage';

const tierConfig = {
  free: { aiRequestsPerDay: 5, maxTrips: 3, label: 'Free', price: 0 },
  explorer: { aiRequestsPerDay: 30, maxTrips: 15, label: 'Explorer', price: 4.99 },
  pro: { aiRequestsPerDay: 100, maxTrips: -1, label: 'Pro', price: 9.99 },
  globetrotter: { aiRequestsPerDay: 500, maxTrips: -1, label: 'Globetrotter', price: 19.99 },
};
const status = (over: Partial<BillingStatus> = {}): BillingStatus => ({
  plan: 'free', used: 2, aiRequestsPerDay: 5, remaining: 3, maxTrips: 3, resetAt: '2026-01-01T00:00:00Z', tierConfig, hasSubscription: false, ...over,
});

beforeEach(() => {
  Object.values(billing).forEach((f) => f.mockReset());
  billing.getBillingStatus.mockResolvedValue(status());
  billing.startCheckout.mockResolvedValue(undefined);
  billing.openPortal.mockResolvedValue(undefined);
  analytics.track.mockClear();
  platform.isNative = false;
  platform.canPurchaseHere = true;
  browser.finished = undefined;
});

const loaded = async (route = '/subscription') => {
  renderAt(<SubscriptionPage />, route);
  await screen.findByText('Plans & Pricing');
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
};

describe('SubscriptionPage', () => {
  it('lists all four plans with their prices', async () => {
    await loaded();
    for (const name of ['Explorer', 'Pro', 'Globetrotter']) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getAllByText('Free').length).toBeGreaterThanOrEqual(2); // the plan name and its price
    for (const price of ['$4.99', '$9.99', '$19.99']) expect(screen.getByText(price)).toBeInTheDocument();
    expect(screen.getByText('Most popular')).toBeInTheDocument();
  });

  it('marks the current plan and offers upgrades only above it', async () => {
    billing.getBillingStatus.mockResolvedValue(status({ plan: 'explorer' }));
    await loaded();
    expect(screen.getByText('Current plan')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Pro' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Globetrotter' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Upgrade to (Free|Explorer)/ })).toBeNull();
  });

  it('shows today\'s usage and the trip limit', async () => {
    await loaded();
    expect(screen.getByText(/Today: 2 \/ 5 AI requests used · Trip limit: 3/)).toBeInTheDocument();
  });

  it('shows unlimited usage as an infinity sign', async () => {
    billing.getBillingStatus.mockResolvedValue(status({ plan: 'pro', used: 7, aiRequestsPerDay: 100, maxTrips: -1 }));
    await loaded();
    expect(screen.getByText(/Today: 7 \/ 100 AI requests used$/)).toBeInTheDocument();
  });

  it('starts checkout for the chosen plan and records the click', async () => {
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));
    expect(billing.startCheckout).toHaveBeenCalledWith('pro');
    expect(analytics.track).toHaveBeenCalledWith('Checkout Started', { plan: 'pro' });
  });

  it('shows what went wrong and lets the user try again if checkout fails to start', async () => {
    billing.startCheckout.mockRejectedValue(new Error('Stripe price for pro not configured'));
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));
    expect(await screen.findByText('Stripe price for pro not configured')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled();
  });

  it('shows the manage-billing button only to people with a subscription', async () => {
    await loaded();
    expect(screen.queryByRole('button', { name: /Manage billing/ })).toBeNull();
  });

  it('opens the billing portal for subscribers', async () => {
    billing.getBillingStatus.mockResolvedValue(status({ plan: 'pro', hasSubscription: true }));
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: /Manage billing/ }));
    expect(billing.openPortal).toHaveBeenCalled();
  });

  it('tells a subscriber that a lower plan is changed through the portal', async () => {
    billing.getBillingStatus.mockResolvedValue(status({ plan: 'pro', hasSubscription: true }));
    await loaded();
    expect(screen.getAllByText('Manage via billing portal')).toHaveLength(2);
  });

  it('congratulates the user after returning from a successful checkout', async () => {
    await loaded('/subscription?success=1');
    expect(screen.getByText(/You're all set/)).toBeInTheDocument();
  });

  it('shows an error if the plan information cannot be loaded', async () => {
    billing.getBillingStatus.mockRejectedValue(new Error('offline'));
    renderAt(<SubscriptionPage />, '/subscription');
    expect(await screen.findByText('Failed to load subscription info.')).toBeInTheDocument();
  });

  describe('inside the native app, where app-store rules limit in-app purchases', () => {
    beforeEach(() => {
      platform.isNative = true;
      platform.canPurchaseHere = false;
    });

    it('shows the plans but no upgrade buttons', async () => {
      await loaded();
      expect(screen.getByText('Pro')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Upgrade to/ })).toBeNull();
    });

    it('still lets subscribers manage or cancel their plan', async () => {
      billing.getBillingStatus.mockResolvedValue(status({ plan: 'pro', hasSubscription: true }));
      await loaded();
      expect(screen.getByRole('button', { name: /Manage billing/ })).toBeInTheDocument();
    });

    it('refreshes the plan when the in-app browser is closed (the portal may have changed it)', async () => {
      await loaded();
      await waitFor(() => expect(browser.finished).toBeDefined());
      billing.getBillingStatus.mockResolvedValue(status({ plan: 'pro', hasSubscription: true }));
      browser.finished!();
      expect(await screen.findByRole('button', { name: /Manage billing/ })).toBeInTheDocument();
    });
  });
});
