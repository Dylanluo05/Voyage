import dotenv from 'dotenv';

// Tests (and the e2e server) set SKIP_DOTENV so they can never pick up a developer's real .env
// (Atlas URL, live API keys) by accident.
if (process.env.SKIP_DOTENV !== '1') dotenv.config();

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

/**
 * Origins the native app's WebView sends: iOS uses capacitor://localhost; Android uses
 * https://localhost (Capacitor's default scheme since v6) or http://localhost. They're listed in
 * CLIENT_ORIGIN so CORS lets the app in, but they are never a place to send a browser or an email link.
 */
export function isAppOrigin(origin: string): boolean {
  return (
    origin.startsWith('capacitor://') ||
    origin.startsWith('ionic://') ||
    origin === 'http://localhost' ||
    origin === 'https://localhost'
  );
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProduction = nodeEnv === 'production';

const jwtSecret = required('JWT_SECRET');
if (jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long');
}

export const env = {
  port: Number(process.env.PORT ?? 4000),
  // In production this must come from a real env var — no localhost fallback.
  // Locally it's convenient to default to a local MongoDB instance.
  mongoUri: isProduction ? required('MONGO_URI') : (process.env.MONGO_URI ?? 'mongodb://localhost:27017/trip_planner'),
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  clientOrigins: (process.env.CLIENT_ORIGIN ?? 'http://localhost:5173')
    .split(',').map(o => o.trim()).filter(Boolean),
  /** The web app's own origin (first entry that isn't a native-app origin), for redirects and email links. */
  get clientOrigin() { return this.clientOrigins.find((o) => !isAppOrigin(o)) ?? this.clientOrigins[0]; },
  nodeEnv,
  isProduction,
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  stripePriceExplorer: process.env.STRIPE_PRICE_EXPLORER ?? '',
  stripePricePro: process.env.STRIPE_PRICE_PRO ?? '',
  stripePriceGlobetrotter: process.env.STRIPE_PRICE_GLOBETROTTER ?? '',
  pexelsApiKey: process.env.PEXELS_API_KEY ?? '',
  resendApiKey: process.env.RESEND_API_KEY ?? '',
  mailFrom: process.env.MAIL_FROM ?? 'Voyage <onboarding@resend.dev>',
  /** This API's own public address, for links that mail apps call directly. */
  apiUrl: process.env.API_PUBLIC_URL ?? 'https://api.voyagetravel.app',
  /** Offer the weekly email. Turn on only once the weekly job is scheduled: it also deletes expired rough areas. */
  weeklyEmailEnabled: process.env.WEEKLY_EMAIL_ENABLED === 'true',
  /** Shown at the bottom of the weekly email. */
  mailPostalAddress: process.env.MAIL_POSTAL_ADDRESS ?? '',
  requireEmailOtp: process.env.REQUIRE_EMAIL_OTP === 'true',
  // Emails are stored lowercase on users, so compare lowercase.
  adminEmails: new Set((process.env.ADMIN_EMAILS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)),
  /** Off switch for reading captions from public TikTok/Instagram pages. Saving by hand keeps working. */
  linkReadingEnabled: process.env.LINK_READING_ENABLED !== 'false',
  sentryDsn: process.env.SENTRY_DSN ?? '',
};
