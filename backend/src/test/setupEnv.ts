// Runs in every test worker before any test file imports app code. config/env.ts reads
// process.env once at import time, so everything it needs must be set here.
process.env.NODE_ENV = 'test';
process.env.SKIP_DOTENV = '1'; // never read the developer's real .env in tests
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-0123456789';
process.env.JWT_EXPIRES_IN = '7d';
// Mixed case on purpose: admin matching must be case-insensitive.
process.env.ADMIN_EMAILS = 'Admin@Example.com';
// The web origin first, then the native app's own origins (iOS and Android WebViews).
process.env.CLIENT_ORIGIN = 'https://voyagetravel.app,capacitor://localhost,https://localhost';
process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
process.env.RESEND_API_KEY = ''; // mailer logs and skips
process.env.WEEKLY_EMAIL_ENABLED = 'true';
process.env.API_PUBLIC_URL = 'https://api.voyagetravel.app';
process.env.REQUIRE_EMAIL_OTP = 'false';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_dummy';
process.env.STRIPE_PRICE_EXPLORER = 'price_explorer';
process.env.STRIPE_PRICE_PRO = 'price_pro';
process.env.STRIPE_PRICE_GLOBETROTTER = 'price_globetrotter';
process.env.PEXELS_API_KEY = '';
process.env.SPOTIFY_CLIENT_ID = 'spotify-id';
process.env.SPOTIFY_CLIENT_SECRET = 'spotify-secret';
process.env.SENTRY_DSN = '';
