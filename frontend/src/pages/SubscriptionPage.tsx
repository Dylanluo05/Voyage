import { Link, useSearchParams } from 'react-router-dom';
import { isNative, canPurchaseHere } from '../utils/native';
import { track } from '../utils/analytics';
import { useEffect, useState } from 'react';
import { getBillingStatus, startCheckout, openPortal, BillingStatus, Plan } from '../api/billing';
import Reveal from '../components/Reveal';
import { Icon } from '../components/Icon';

const TIER_ORDER: Plan[] = ['free', 'explorer', 'pro', 'globetrotter'];

const TIER_FEATURES: Record<Plan, string[]> = {
  free: [
    '3 trips',
    '5 AI requests / day',
    '10 link reads / day for Saved',
    'AI trip chat & itinerary planning',
    'Drag-and-drop itinerary builder',
    'Flight & hotel tracking',
    'Expense splitting',
    'Collaborative trips',
    'Public sidequests & claims',
  ],
  explorer: [
    '15 trips',
    '30 AI requests / day',
    '30 link reads / day for Saved',
    'Everything in Free',
    'Trip playlist (Spotify export)',
    'AI photo suggestions',
    'Weather forecasts',
    'Commute time estimates',
  ],
  pro: [
    'Unlimited trips',
    '100 AI requests / day',
    '100 link reads / day for Saved',
    'Everything in Explorer',
    'AI day planning & regeneration',
    'Trip log & memory',
    'Guest photo uploads',
  ],
  globetrotter: [
    'Unlimited trips',
    '500 AI requests / day',
    '200 link reads / day for Saved',
    'Everything in Pro',
    'Priority support',
  ],
};

const TIER_ACCENT: Record<Plan, string> = {
  free:         'var(--ink-faint)',
  explorer:     'var(--ink)',
  pro:          'var(--accent)',
  globetrotter: 'var(--ink)',
};

const TIER_BADGE: Record<Plan, string | null> = {
  free:         null,
  explorer:     null,
  pro:          'Most popular',
  globetrotter: null,
};

export default function SubscriptionPage() {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkoutLoading, setCheckoutLoading] = useState<Plan | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [error, setError] = useState('');

  // Read from the router (not window.location) so a deep link back from Stripe, which navigates
  // within the already-open page, shows the banner and refreshes the plan.
  const [searchParams] = useSearchParams();
  const justUpgraded = searchParams.get('success') === '1';

  useEffect(() => {
    getBillingStatus()
      .then(setStatus)
      .catch(() => setError('Failed to load subscription info.'))
      .finally(() => setLoading(false));
  }, [justUpgraded]);

  // In the app, the user may dismiss Stripe's in-app browser without a deep link firing
  // (e.g. closing the portal after cancelling); refresh the plan when it closes.
  useEffect(() => {
    if (!isNative) return;
    let remove: (() => void) | undefined;
    let cancelled = false;
    void import('@capacitor/browser').then(async ({ Browser }) => {
      const handle = await Browser.addListener('browserFinished', () => {
        setCheckoutLoading(null);
        setPortalLoading(false);
        getBillingStatus().then(setStatus).catch(() => undefined);
      });
      if (cancelled) void handle.remove();
      else remove = () => void handle.remove();
    });
    return () => {
      cancelled = true;
      remove?.();
    };
  }, []);

  const handleUpgrade = async (tier: Plan) => {
    if (tier === 'free') return;
    setCheckoutLoading(tier);
    setError('');
    try {
      track('Checkout Started', { plan: tier });
      await startCheckout(tier as Exclude<Plan, 'free'>);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setCheckoutLoading(null);
    }
  };

  const handlePortal = async () => {
    setPortalLoading(true);
    setError('');
    try {
      await openPortal();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setPortalLoading(false);
    }
  };

  const currentPlan = status?.plan ?? 'free';
  const tierConfig = status?.tierConfig;

  return (
    <div className="sub-page">
      <div className="sub-header">
        <h1>Plans & Pricing</h1>
        <p className="sub-tagline">Choose the plan that fits your travel style.</p>
        {justUpgraded && (
          <div className="sub-success-banner">
            You're all set! Your plan has been upgraded.
          </div>
        )}
        {error && <div className="error" style={{ maxWidth: 480, margin: '0 auto' }}>{error}</div>}
      </div>

      {loading ? (
        <p className="muted" style={{ textAlign: 'center' }}>Loading…</p>
      ) : (
        <>
          <Reveal className="sub-grid" variant="up" stagger>
            {TIER_ORDER.map((tier) => {
              const config = tierConfig?.[tier];
              const isCurrent = tier === currentPlan;
              const isDowngrade = TIER_ORDER.indexOf(tier) < TIER_ORDER.indexOf(currentPlan);
              const badge = TIER_BADGE[tier];
              const accent = TIER_ACCENT[tier];
              const price = config?.price ?? 0;

              return (
                <div
                  key={tier}
                  className={`sub-card${isCurrent ? ' sub-card--current' : ''}${tier === 'pro' ? ' sub-card--featured' : ''}`}
                  style={{ '--tier-accent': accent } as React.CSSProperties}
                >
                  {badge && <div className="sub-badge">{badge}</div>}
                  <div className="sub-card-header">
                    <span className="sub-tier-name">{config?.label ?? tier}</span>
                    <div className="sub-price">
                      {price === 0 ? (
                        <span className="sub-price-amount">Free</span>
                      ) : (
                        <>
                          <span className="sub-price-amount">${price}</span>
                          <span className="sub-price-period">/mo</span>
                        </>
                      )}
                    </div>
                  </div>

                  <ul className="sub-features">
                    {TIER_FEATURES[tier].map((f) => (
                      <li key={f} className="sub-feature">
                        <span className="sub-check"><Icon name="check" size={13} /></span>
                        {f}
                      </li>
                    ))}
                  </ul>

                  <div className="sub-card-footer">
                    {isCurrent ? (
                      <div className="sub-current-label">Current plan</div>
                    ) : isDowngrade ? (
                      <div className="sub-downgrade-note">
                        {status?.hasSubscription
                          ? 'Manage via billing portal'
                          : 'Your current plan'}
                      </div>
                    ) : !canPurchaseHere ? null : (
                      <button
                        className="sub-cta-btn"
                        style={tier === 'pro' ? { background: 'var(--accent)', color: '#fff' } : undefined}
                        disabled={checkoutLoading !== null}
                        onClick={() => handleUpgrade(tier)}
                      >
                        {checkoutLoading === tier ? 'Redirecting…' : `Upgrade to ${config?.label ?? tier}`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </Reveal>

          <p className="muted small" style={{ marginTop: 16, textAlign: 'center' }}>
            Paid plans renew automatically every month at the price shown until you cancel. Cancel
            anytime from "Manage billing"; you keep paid features until the end of the period you
            paid for. Payments are processed by Stripe. See our <Link to="/terms">Terms</Link>.
          </p>

          {status?.hasSubscription && (
            <div className="sub-manage-row">
              <button
                className="ghost"
                disabled={portalLoading}
                onClick={handlePortal}
              >
                {portalLoading ? 'Loading…' : 'Manage billing & cancel subscription'}
              </button>
              <p className="muted small">You'll be redirected to Stripe's secure billing portal.</p>
            </div>
          )}

          {status && (
            <div className="sub-usage-row">
              <span className="muted small">
                Today: {status.used} / {status.aiRequestsPerDay === -1 ? '∞' : status.aiRequestsPerDay} AI requests used
                {status.maxTrips !== -1 && ` · Trip limit: ${status.maxTrips}`}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
