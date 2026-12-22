# Architecture

Technical reference. `CLAUDE.md` has the 10-line version; this has the rest. For *why* things are this way see `docs/DECISIONS.md` (IDs like D-005 below).
The older `README.md` describes features for humans; trust the code over any doc.

## Shape

```
Browser / iOS / Android app ──HTTPS──▶ Render: Express API (api.voyagetravel.app) ──▶ MongoDB Atlas
        │  (Vercel serves the SPA)            │  ├─ Anthropic (chat, import, vibe, quest photo check)
        │                                     │  ├─ Stripe (optional), Spotify, Pexels, Resend
        └─ uploads photos straight to Cloudinary  └─ MTA GTFS-realtime feeds (NYC transit widget)
```

Three npm projects, no root `package.json`: `backend/` (port 4000), `frontend/` (5173), `e2e/` (own ports 4100/5174). `scripts/` and `.github/workflows/ci.yml` are repo-level.

## Backend (`backend/src`)

- **App assembly.** `app.ts` exports `createApp({ disableRateLimit?, quiet? })`: helmet, CORS (`env.clientOrigins`), logging, the Stripe webhook with `express.raw()` **before** `express.json({limit:'1mb'})`, rate limiters
  (auth: 20 per 15 min per IP, `/me` exempt; rest: 300), routers, JSON 404, `errorHandler`. `index.ts` only connects Mongo and listens. `instrument.ts` (Sentry) is imported first.
- **Routes → controllers** (`routes/*.ts`, `controllers/*.ts`): `auth`, `trips` (largest: items, groups, reorder, reactions, collaborators, budget, hotels, flights, expenses, payments, log, playlist, share, calendar, SSE, chat, import),
  `public` (share view + guest photos), `users`, `billing`, `photos`, `public-sidequests`, `spotify`, `transit`, `reports`, `admin`, `saved-places`.
- **Models** (`models/`): `Trip` (aggregate, D-001), `User` (profile, `aiUsage`, `xp`, `badges`, `sidequestHistory`, `emailVerified`), `PublicSidequest` (claims, completions, reviewRequests, comments, event), `SavedPlace` (D-032), `EmailOtp`, `PasswordReset`, `Report`, `AiCostLog`.
- **Libs** (`lib/`): `aiQuota` (D-006), `aiCost`, `vibeInterpreter`, `tripEvents` + `sseTokens` (D-005), `spotify`, `mailer`, `calendar` (.ics), `mta` (+ `data/mtaStations.json`), `appLinks` (web/deep-link return URLs), `interests`, `sidequestView` (privacy filter, D-009),
  `urls` (https and Cloudinary-only validators), `otp`, `passwordReset`, `pendingInvites`, `accountDeletion`, `stripe`.
- **Errors.** Throw `HttpError(status, msg)` or let `ZodError`/Mongoose `CastError`/`ValidationError` propagate; `middleware/error.ts` maps them (400/…); anything else is a 500 with the message hidden in production and reported to Sentry. Validate request bodies with zod, **before** spending AI quota.
- **Config** (`config/env.ts`): required `JWT_SECRET` (≥ 32 chars; `MONGO_URI` in production). `env.clientOrigin` = first non-native `CLIENT_ORIGIN`; `env.adminEmails` lower-cased. `SKIP_DOTENV=1` stops `.env` loading (tests).
  Other vars: `JWT_EXPIRES_IN`, `ANTHROPIC_API_KEY`, `SPOTIFY_CLIENT_ID/SECRET`, `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`/`STRIPE_PRICE_{EXPLORER,PRO,GLOBETROTTER}`, `PEXELS_API_KEY`, `RESEND_API_KEY`, `MAIL_FROM`, `REQUIRE_EMAIL_OTP`, `ADMIN_EMAILS`, `SENTRY_DSN`.
- **Scripts** (`scripts/`, run with `npx ts-node`): quest seeding/tagging, migrations. Dry run unless `--write` (D-018).

### Auth
JWT `{sub,email}` signed by `signToken`, verified by `requireAuth` (`optionalAuth` for public reads, `requireAdmin` after it). Password (bcrypt) with optional email OTP, Google (server verifies the access token with Google), password reset by emailed one-time token. D-003, D-004.

### Real time
Mongoose `post('save')` on `Trip` → `notifyTripUpdate(tripId)` → every open `GET /api/trips/:id/events` stream for that trip gets `event: updated`. Clients get a token from `POST /api/trips/:id/sse-token`. 30 s heartbeats. D-005.

### AI
`tripChat` streams text and executes tools server-side (`add_itinerary_items` ≤3, `replace_day` ≤12 and clears that day's groups, `add_photos`), clamps days into the trip, keeps only valid `HH:mm`, then asks the model for a short confirmation.
`importController` turns pasted hotel/flight emails into JSON. `completePublicSidequest` sends the proof photo URL to Haiku vision. Every one calls `checkAndIncrementQuota` and `recordAiCost`.

### Saved places
`lib/socialLinks` parses a pasted link and reads the public post page (allow-listed hosts, re-checked on every redirect); `lib/placeExtractor` asks Haiku for place names; the browser matches them on Google Places (`utils/placeLookup.ts`) and the user confirms.
One save per place per user (`dedupeKey`, unique index), with any number of source posts. `tryUseLinkRead` is a daily allowance separate from the AI quota. `LINK_READING_ENABLED=false` turns page reading off.
Planning (`savedPlansController`, `lib/planDraft`): the browser groups saves by area (`utils/areas.ts`), the server drafts days (Haiku, or by distance without AI), the user reviews in `PlanPanel`, then a `Trip` is created. One day = outing (`Trip.isOuting`, D-033).
Visits and nudges (`savedVisitsController`, D-034): `lib/placeRewards` (photo check, XP ledger), `lib/weeklyEmail` run by `scripts/sendWeeklyEmails` from a scheduler, `lib/emailLinks` (signed confirm/unsubscribe links, `POST /api/public/email/:action`, page `/email/:action`). `lib/areas.ts` mirrors `frontend/src/utils/areas.ts`.

### Billing
Plans live in `User.aiUsage.plan`; set only by the Stripe webhook. `createCheckoutSession`/`createPortalSession` accept `native: true` and use `httpsReturnUrl` (→ `/app-return`). D-010, D-026.

## Frontend (`frontend/src`)

- **Entry/routing.** `main.tsx` (Sentry, analytics, `initNative()`, Google provider) → `App.tsx` routes; every page except Home is `lazy`. `ProtectedRoute` guards private pages; `GoogleMapsProvider` wraps map pages. `NativeLinkHandler`, `TabBar` and `NavBar` are in the shell.
- **State.** No global store. `AuthContext` (user, offline-tolerant, expiry event, D-027); pages hold trip state and refetch on SSE events (`useTripLiveUpdates`). `api/*.ts` wrap `apiFetch` (`ApiError`, token from `localStorage['trip_planner_token']`).
- **Trip workspace.** `pages/TripDetailPage.tsx` (~1,300 lines) hosts `TripWorkspace` panes: itinerary (`@dnd-kit` drag and drop), map, weather, assistant (`TripChatPanel`), flights, hotels, budget, expenses (`ExpenseSplitPanel` + `utils/expenses.ts`), travelers, linked sidequests, playlist, log.
- **Quests.** `pages/SidequestsPage.tsx` + `components/quests/*` (tiles, sheet, overlays, map with clustered pins, cover logic), `utils/ranks.ts`, `utils/geo.ts`.
- **Utils worth knowing.** `native.ts` (platform wrappers), `deepLink.ts`, `shareLink.ts`, `files.ts`, `camera.ts`, `location.ts`, `image.ts` (compress + Cloudinary upload), `budget.ts`, `dates.ts`, `analytics.ts`.
- **Theming.** `data-theme` on `<html>` set by an inline script in `index.html` from `localStorage['voyage-theme']`; `useTheme` toggles it and syncs the native status bar. Design rules: `docs/DESIGN.md`.
- **Env** (build time, `VITE_*`): see `docs/MOBILE.md` and `frontend/.env.example`.

## Deployment

- **Frontend: Vercel.** `frontend/vercel.json` rewrites everything to `index.html`, except `/share/:token` for crawler user agents, which goes to the function `frontend/api/share-meta.js` (link previews; needs `API_URL`). Security headers and the COOP header (Google popup) are set there.
- **Backend: Render** (paid instance), `npm run build` then `npm start` (`dist/index.js`). Build uses `tsconfig.build.json` (no tests). **Database: Atlas.** DNS Cloudflare. Mail: Resend on `voyagetravel.app`.
- Deploys are triggered by Render/Vercel from `main`; CI is a separate test gate (D-021, D-030). Owner-only launch tasks: `LAUNCH_CHECKLIST.md`.
- **Single backend instance only:** SSE state, token store and quest cooldowns are in memory.

## Limits to remember

Trip: 500 items, 200 log photos, 200 playlist tracks, 100 Discover results. Quests: 5 created/day, 10 completion attempts/day, 60 s retry cooldown per quest, ≤4 interests, ≤12 places. Chat: 4,000 chars/message, last 20 messages sent. Import text ≤12,000 chars. Request body ≤1 MB.

## Testing

Layers, commands, environment and the feature→test map: `TESTING.md`.
