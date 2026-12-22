# Testing Voyage

How Voyage is tested, how to run it, what is covered, what is not, and a running record of what we have
found and changed. **This file is maintained alongside the code**: see [Keeping tests in sync](#keeping-tests-in-sync).

Last full run: **2026-12-22** — backend 655 passed, frontend 386 passed, e2e 157 passed (1198 total), 0 failing.

---

## 1. The layers

| Layer | Tool | Where | What it proves | Tests | Time |
|---|---|---|---|---|---|
| **Unit** | Vitest | `backend/src/lib`, `config`, `middleware`; `frontend/src/utils`, `hooks`, `context` | One function/hook behaves, including edge cases | ~330 | seconds |
| **Integration (API)** | Vitest + supertest + a real MongoDB | `backend/src/routes/*.test.ts` | The real Express app + Mongoose + validation + auth + permissions, over HTTP | ~320 | ~30 s |
| **Component** | Vitest + Testing Library (jsdom) | `frontend/src/components`, `pages` | A screen renders and reacts to input/API results | ~120 | seconds |
| **End-to-end** | Playwright (Chromium) | `e2e/tests/*.spec.ts` | Real browser ↔ real frontend ↔ real API ↔ real DB, desktop **and** phone-sized | 139 (85 desktop, 54 mobile) | ~50 s |
| **Drift guards** | Vitest | `backend/src/test/parity.test.ts`, `docs.test.ts`, `backend/src/lib/interests.test.ts` | Things that must stay in sync across files/packages do: plan copy vs limits, native config, interest keys, and the docs' size budgets and cross-references | 43 | instant |

Counts: backend 655 tests / 36 files · frontend 386 / 31 files · e2e 157 / 11 files.
Backend statement coverage ≈ 96 %. Frontend statement coverage is ≈ 18 % overall *by design*: the logic-heavy
code (utils, hooks, auth context, API client) is covered in depth, while the very large page components
(`TripDetailPage` 1,268 lines, `SidequestsPage`, …) are exercised by the e2e layer instead of unit tests.

There is no ESLint config in the repo; `npm run typecheck` (strict TypeScript) is the static check and it
**includes the test files**.

## 2. Running tests

```bash
scripts/test-all.sh            # everything CI runs, in CI's order (typecheck → backend → frontend → e2e)
scripts/test-all.sh --fast     # skip the browser tests
```

Per package:

```bash
cd backend  && npm test                 # unit + integration   (npm run test:watch, npm run test:coverage)
cd frontend && npm test                 # unit + component     (npm run test:watch, npm run test:coverage)
cd e2e      && npm test                 # all browser tests
cd e2e      && npm run test:mobile      # only the phone-sized project
cd e2e      && npx playwright test tests/auth.spec.ts -g "logging out"   # one test
cd e2e      && npm run report           # open the HTML report from the last run
cd e2e      && npx playwright test --ui # step through tests visually
```

First-time setup: `npm install` in `backend/`, `frontend/` **and** `e2e/`, then `cd e2e && npx playwright install chromium`.

**What you need on your machine**

- Backend tests need a MongoDB. By default `mongodb-memory-server` starts a throwaway one, using your local
  `mongod` if it finds one (Homebrew/`/usr/bin`) and otherwise downloading a binary on first run. To use an
  existing server instead, set `TEST_MONGO_URI=mongodb://localhost:27017` (CI does this).
- e2e starts its own API (port **4100**) and Vite dev server (port **5174**), so it never collides with your
  `npm run dev` on 4000/5173. It reuses servers that are already running when not in CI.

## 3. How the test environment is built (and why it is safe)

Everything is arranged so that running tests **cannot touch real data or spend real money**:

- **No real secrets.** `config/env.ts` skips `dotenv` when `SKIP_DOTENV=1`, which the backend test setup and the
  e2e server both set. A developer's real `backend/.env` (Atlas URL, live API keys) is never read. The
  e2e Playwright config pins the frontend's `VITE_*` values, even to empty, for the same reason.
- **Throwaway database.** Each backend test *file* gets its own database inside one shared in-memory MongoDB,
  so files run in parallel without interfering. e2e uses one in-memory DB; each test signs up its own users
  (unique emails) instead of resetting state, so tests parallelise.
- **External services are replaced, not called.**
  - Anthropic: unit/integration tests mock the SDK; e2e points `ANTHROPIC_BASE_URL` at a small scripted fake
    (`backend/src/test/e2eServer.ts`) that streams real Anthropic-format events, so the chat UI, tool calls and
    quota are tested end-to-end. Send "add …" → it adds an itinerary item; "replace day" → replaces a day.
  - Stripe, Spotify, Google OAuth, Resend, Pexels, the MTA feed: mocked per test. In e2e, Stripe/Spotify/email/
    Pexels are simply unconfigured, which the app is designed to tolerate.
  - Browser side: every request that is not to our own servers is blocked or stubbed (Google Maps, fonts,
    analytics blocked; Cloudinary upload returns a canned URL) — see `isolateNetwork` in `e2e/tests/fixtures.ts`.
- **The real app, not a copy.** `backend/src/app.ts` exports `createApp()`; `index.ts` and every test use that
  same function. (`createApp({ disableRateLimit: true })` is only for tests; `security.test.ts` runs the real
  limiters.)
- **Test code never ships.** `npm run build` in `backend/` uses `tsconfig.build.json`, which excludes
  `src/test/` and `*.test.ts`.

### e2e projects

`playwright.config.ts` defines two projects on the same Chromium engine the Android WebView uses:

- `desktop-chromium` — everything except `mobile.spec.ts`.
- `mobile-chromium` — a Pixel-7-sized touch device running `mobile`, `auth` and `trips` specs.

## 4. Conventions

1. **Name tests as sentences about behaviour** ("rejects an end date before the start date"), not about
   functions. A failing test's name should tell you what is broken.
2. **Test the user-visible rule, then the edge.** Happy path, then: empty/zero/huge input, wrong user, signed
   out, double submit, repeated action, network failure, and "what if the server says no".
3. **Assert the side effect, not just the response.** "It returned 200" is weak; check the database, the
   other user's screen, the XP, the email that was (not) sent.
4. **Write the failing test first when fixing a bug.** Every item marked *Fixed* in §8 has a test that failed
   before the fix. Run it, watch it fail for the right reason, then fix.
5. **Prefer the real thing to a mock.** Integration tests hit real Mongo through the real routes. Mock only
   what is outside our control (Anthropic, Stripe, Spotify, Google, email, network).
6. **Don't depend on test order or shared data.** Create what you need (`signup()`, `api.register()`); use
   unique values (`uniqueEmail()`, a per-test location string for quests).
7. **Wait for UI, never for time.** In Playwright use `expect(...).toBeVisible()` auto-waiting. The app holds
   open SSE connections, so "network idle" never happens; `waitForTimeout` is only for asserting that
   something did *not* happen.
8. **After changing a test helper, run a mutation check** (§9): break the code on purpose and confirm the tests
   go red.

### Helpers worth knowing

| Helper | Does |
|---|---|
| `backend/src/test/helpers.ts` `signup()`, `createTrip()`, `addItem()`, `addCollaborator()`, `bearer()` | Arrange data through the real API |
| `backend/src/test/db.ts` `connectTestDb`, `clearDb` | Per-file database |
| `e2e/tests/fixtures.ts` `test`, `api`, `signInAs()`, `isolateNetwork()` | Playwright test with isolated network; `api.register()/createTrip()/seedQuests()/setPlan()` |
| `frontend/src/test/render.tsx` `renderAt()` | Render inside a router and assert where it navigated |
| `/__e2e/seed/quests`, `/__e2e/plan` (e2e server only) | Bulk-seed quests, set a user's plan |

## 5. Keeping tests in sync

**The rule: a change to behaviour changes a test in the same commit.**

- Adding a feature → add tests at the lowest layer that can prove it, plus an e2e test if it is a user journey.
- Changing a feature → update the tests that described the old behaviour (do not just delete them).
- Fixing a bug → add the test that would have caught it (§4.4).
- Changing a rule that lives in two places → update the **drift guard** (`parity.test.ts`).

How it is enforced:

1. **CI check "Tests changed with the code"** (`scripts/check-tests-updated.sh`, pull requests only) fails
   when application code changed and no test file did. Application code = backend
   `controllers|routes|lib|models|middleware|config|app.ts`, frontend `pages|components|hooks|context|api|utils`.
   For a change that genuinely needs no test (copy edit, refactor already covered) put `[skip-test-check]` in
   the PR title or a commit message.
2. **`CLAUDE.md`** tells Claude Code to do the above and to update this file.
3. **This file**: when you add a layer, helper, or discover a new class of bug, update §6 (coverage map),
   §8 (audit/bug log) or §10 (progress log / process).

## 6. Coverage map — which tests guard which feature

| Feature | Backend (Vitest) | Frontend (Vitest) | e2e (Playwright) |
|---|---|---|---|
| Register / login / OTP / Google / password reset | `routes/auth.test.ts` | `context/AuthContext`, `pages/LoginPage` (+Register, OTP), `hooks/useGoogleSignIn` | `auth.spec.ts` |
| Session handling (expired token, offline launch) | `middleware`, `auth.test.ts` | `AuthContext.test`, `api/client.test` | `auth.spec.ts` (mid-use 401, offline launch) |
| Trips CRUD, access control, quota | `routes/trips.core.test.ts`, `lib/aiQuota.test.ts` | — | `trips.spec.ts` |
| Itinerary items, groups, reorder, reactions | `trips.core.test.ts` | — | `trips.spec.ts`, `collaboration.spec.ts` |
| Collaboration, invites, live updates (SSE) | `trips.collab.test.ts`, `sse.test.ts`, `lib/sseTokens`, `lib/tripEvents` | `hooks/useTripLiveUpdates` (web + native) | `collaboration.spec.ts` (live, background, offline) |
| Budget, hotels, flights, expenses, payments | `trips.money.test.ts` | `utils/expenses`, `utils/budget`, `ExpenseSplitPanel`, `HotelsPanel` | — |
| Sharing, Discover, guest photos, calendar export | `trips.collab.test.ts`, `lib/calendar.test.ts` | `utils/shareLink`, `utils/files` | `discover.spec.ts`, `trips.spec.ts` |
| Playlist + Spotify export | `trips.collab.test.ts`, `spotify.test.ts` | `PlaylistPanel` | — |
| AI chat (stream, tools, quota) | `chat.test.ts` | — | `assistant.spec.ts` |
| AI booking import | `import.test.ts` | `HotelsPanel` (import flow) | — |
| Quests, XP, AI photo check, human review, events | `sidequests.test.ts`, `lib/sidequestView`, `lib/interests` | — | `sidequests.spec.ts` |
| Billing (Stripe checkout, portal, webhook) | `billing.test.ts` | `pages/SubscriptionPage` | `account.spec.ts` (display) |
| Profile, account deletion | `users.test.ts` | — | `account.spec.ts` |
| Reports, admin dashboard | `reports.test.ts` | — | `account.spec.ts` |
| Transit (MTA), photo search | `transit.test.ts`, `photos.test.ts` | — | — |
| Email content | `lib/mailer.test.ts` | — | — |
| Security: CORS, headers, rate limits, body limits | `security.test.ts`, `middleware/error.test.ts` | — | `smoke.spec.ts` (CORS) |
| **Docs / context system** (size budgets, references, decision log) | `backend/src/test/docs.test.ts` | — | — |
| **Mobile app** (native wrappers, deep links, status bar, camera, location, tab bar, layout) | `lib/appLinks.test.ts`, `parity.test.ts` (native config), `security.test.ts` (native CORS origins) | `utils/native`, `camera`, `location`, `deepLink`, `NativeLinkHandler`, `TabBar`, `AppReturnPage`, `useTheme`, `frontend/scripts/check-native-env.test.mjs` | `mobile.spec.ts`, `account.spec.ts` (deep link), `collaboration.spec.ts` |
| Every page renders without throwing | — | — | `pages.spec.ts` |

### Saved places
Links, redirects, captions: `backend/src/lib/socialLinks.test.ts` · AI output: `placeExtractor.test.ts` · API, privacy, allowance, dedupe, wishlist copy: `backend/src/routes/savedPlaces.test.ts` ·
page: `frontend/src/pages/SavedPage.test.tsx`, `utils/placeLookup.test.ts` · journeys (desktop and phone): `e2e/tests/saved.spec.ts`. Not automated: real TikTok/Instagram pages, real Google matches and photos, real AI output.
Planning: draft parsing and fallback `backend/src/lib/planDraft.test.ts` · drafts, outings, limits, add to trip, what the public sees `backend/src/routes/savedPlans.test.ts` · areas and suggestions `frontend/src/utils/areas.test.ts` · outings section `TripsPage.test.tsx`.
Visits, XP, "did you make it?", consent and the weekly email: `backend/src/routes/savedVisits.test.ts` (Resend and AI faked) · email links page `EmailLinkPage.test.tsx`. Not automated: a real email in a real inbox, real photo checks, the phone camera.

## 7. CI / CD

`.github/workflows/ci.yml` runs on every pull request, every push to `main`, and on demand:

| Job | Runs | Fails the build when |
|---|---|---|
| `backend` | typecheck → production build → tests + coverage (Mongo 7 service container) | any of those fail |
| `frontend` | typecheck → tests + coverage → production build | any fail |
| `e2e` | installs Chromium → `playwright test` (both projects). Uploads the HTML report always and traces on failure | any test fails (2 retries on CI) |
| `tests-updated` (PRs only) | `scripts/check-tests-updated.sh` | app code changed with no test change (§5) |

**To make this actually block bad merges** (a one-time GitHub setting I cannot change from the repo):
*Settings → Branches → Branch protection rule for `main` → Require status checks* → select `Backend`, `Frontend`,
`End-to-end (Playwright)`, `Tests changed with the code`.

**Deploys are not part of this workflow.** CI is the gate; it does not push to production. To make deploys wait
for green CI: Render → service → *Auto-Deploy: "After CI checks pass"*; Vercel → project → *Git → Ignored Build
Step* / disable auto-deploy and deploy from a workflow you add. Decide that deliberately; it was left alone.

## 8. Audit of 2026-12-21 — findings

A read-through of the whole backend and frontend (with the unfinished mobile conversion as the priority), then
tests written around what was found. **Severity:** H = users/money/security affected, M = wrong behaviour users
will hit, L = polish / hardening.

### Fixed (each has a regression test)

| # | Sev | Area | Problem → fix |
|---|---|---|---|
| 1 | **H** | Mobile / Android | Docs told you to allow `http://localhost` in `CLIENT_ORIGIN`, but Capacitor 8's Android WebView origin is `https://localhost` (verified in `CapConfig.java`). Following the docs, **every API call from Android would be blocked by CORS.** → `.env.example` corrected; `parity.test.ts` + `security.test.ts` pin it. |
| 2 | **H** | Mobile | Trip **Share** button copied `window.location.origin/share/…`, which inside the app is `capacitor://localhost/…` — a dead link for the recipient. → `utils/shareLink.ts` (public site URL; `VITE_WEB_URL`), with clipboard fallback. |
| 3 | **H** | Mobile | Login/register inputs rendered at **15 px**, so iOS zooms the page on focus. The earlier "16 px on touch" rule lost to more specific selectors (`.au-main .form input { font-size: 1rem }`, and 1 rem is 15 px here). → `!important` in the `pointer: coarse` block. Found by the e2e phone project. |
| 4 | M | Mobile | A phone app suspended past the 7-day token life kept showing a signed-in UI where every call failed. → `apiFetch` signals a rejected token; `AuthContext` signs out and clears the profile cache. |
| 5 | M | Mobile | Calendar export used `<a download>`, which native WebViews ignore. → `utils/files.ts` uses the share sheet on native, with a clear message if unsupported. **Needs a device check** (§9). |
| 6 | M | Mobile | Status-bar icons were set once at launch, so toggling dark mode left them unreadable. → `syncStatusBar()` follows the theme. |
| 7 | M | Mobile | Spotify refusal/failure redirected to the web origin even from the app and the UI never showed `spotify_error` at all. → state verified first; errors return to the same place the user started (trip page / app deep link); `PlaylistPanel` shows plain-language messages. |
| 8 | M | Mobile | Nothing stopped `npm run cap:sync` from baking `VITE_API_URL=http://localhost:4000` into a phone build. → `frontend/scripts/check-native-env.mjs` runs first (`CAP_ALLOW_LOCAL_API=1` to override). |
| 9 | M | Mobile / a11y | Tab bar lost `aria-current` on related pages (NavLink overwrote it). → plain `Link`. |
| 10 | M | Auth | An invalid Google token returned **500**. → 401 (Google 4xx) / 502 (unreachable). |
| 11 | M | Auth | Password-reset cooldown returned **429 only for real accounts**, revealing who is registered. → silent no-op inside the cooldown. |
| 12 | M | Trips | `PUT /api/trips/:id` accepted an end date before the start and **never notified collaborators** (used `findOneAndUpdate`, which skips the save hook). → validates against stored dates; saves via the document so SSE fires. |
| 13 | M | Errors | A malformed id anywhere (`/api/…/abc`) produced **500 + Sentry noise**. → `CastError`/`ValidationError` → 400. |
| 14 | M | Trips | Rating an item with a bad id → 500; rating a non-existent item let any member grow the document without bound. → 400 / 404. |
| 15 | M | Trips | `createGroup` around non-existent items created an empty group. → 400. |
| 16 | M | Playlist | Unlimited playlist size, and Spotify export failed past 100 tracks. → cap 200; export in batches of 100. |
| 17 | M | AI import | Validation ran **after** spending AI quota (bad input cost a request); broken model JSON → 500. → validate first; 422. |
| 18 | M | AI chat | `replace_day` left empty group headers; model-supplied times (`"12pm"`) were stored unvalidated and later broke calendar export. → groups removed; only real `HH:mm` kept. |
| 19 | M | Calendar | Unparseable times produced `NaN` in the `.ics`; a bare CR in notes could inject calendar properties. → fall back to all-day; CR/LF normalised. |
| 20 | M | Config | `ADMIN_EMAILS` was case-sensitive (users are stored lowercase), so `Admin@…` silently was not an admin. → lowercased. |
| 21 | M | Config | Emails and some redirects used the *first* `CLIENT_ORIGIN` entry, which is the app's `capacitor://localhost` if listed first. → `env.clientOrigin` skips native origins. |
| 22 | L | Email | Subjects were HTML-escaped (`&amp;`, `&#39;` shown to users). → plain text. |
| 23 | L | Discover | `/api/trips/public` returned every public trip, unbounded. → newest 100. |
| 24 | L | Quests | Invalid trip id → 500; event enrollment cap used `===`. → 400; `>=`. |
| 25 | L | Reports | A report on a completion/comment didn't need to say which. → required. |
| 26 | L | Profile | Wishlist unbounded. → ≤ 50 entries × 100 chars. |
| 27 | L | Budget | Unreadable hotel dates (e.g. from an imported email) made the total `NaN`. → one night. |
| 28 | L | Client | A gateway's HTML error page threw a raw `SyntaxError` at the UI. → `ApiError`. |
| 29 | L | Privacy | Logging out after an offline launch left the cached profile on the device. → cleared. |
| 30 | L | Safety | `config/env.ts` loaded the developer's real `.env` under test. → `SKIP_DOTENV`. |

### Open — found, deliberately not changed (needs your decision)

| # | Sev | Finding | Why it was left |
|---|---|---|---|
| O1 | M | **JWTs cannot be revoked.** After a password reset, an account takeover by Google linking, or a logout, old tokens stay valid until they expire (7 days). | Needs a token-version field on `User`; a design change. |
| O2 | M | **Login rate limit is per IP (20 / 15 min).** Your audience is students on shared campus Wi-Fi / carrier NAT, where one IP is many people. | Tuning decision (key on IP + email?). |
| O3 | M | **The pricing page promises features the server never gates** (playlist export, trip log, guest uploads, weather, commute…). Only AI requests/day and trip count are enforced. | Product/legal decision: enforce or reword. (Copy ↔ limits *numbers* are now guarded by `parity.test.ts`.) |
| O4 | M | Account deletion proceeds even if cancelling the Stripe subscription fails, so a user can be deleted yet still billed. | Deliberate trade-off (never lock a user in); `users.test.ts` documents it. Consider alerting. |
| O5 | M | **Android Google sign-in can return no access token** (known gap in PROGRESS.md). The app now shows an error instead of hanging. | Fix is to accept ID tokens on `/api/auth/google`; needs a backend client-ID setting. |
| O6 | L | SSE and one-time tokens are process-local (single instance only). | Known; needs Redis if you scale out. |
| O7 | L | Quest cooldown and daily-completion maps are in memory and never pruned. | Same as O6. |
| O8 | L | The trip workspace picks its tab from the URL hash **at load only**; a later hash change/back button doesn't switch tabs. (Found while writing e2e.) | UX call. |
| O9 | L | Deleting a trip or removing reported content doesn't notify connected collaborators. | Minor. |
| O10 | L | Spotify exports are created `public: true`. `/api/public-sidequests/leaderboard` is public. | Product call. |
| O11 | L | The "5 quests per day" limit also applies to admins. | Harmless; just surprising. |
| O12 | L | `.ics` lines aren't folded at 75 octets (RFC 5545 *should*); most clients cope. | Low value. |
| O13 | L | Model IDs `claude-sonnet-4-6` / `claude-haiku-4-5-20251001` are hard-coded (already on LAUNCH_CHECKLIST). | Owner task. |

### Confirmed not a problem

- **Cold-start deep links**: Capacitor retains `appUrlOpen` until a listener attaches on both iOS
  (`retainUntilConsumed: true`) and Android, so a `voyage://` launch is not lost.
- **Quota race**: the audit's atomic quota fix holds (25 simultaneous requests → exactly 5 succeed).
- **Stripe webhook** receives the raw body and verifies signatures; plan upgrades/downgrades/cancels all tested.

## 9. Mobile conversion — what automation proves, and what only a device can

**Proven by tests:** CORS for both native origins · deep-link parsing and open-redirect protection · Stripe/Spotify
return paths (web and native) · billing hidden in the app by default · API-URL build guard · live-update
reconnect (new token, backoff, background/foreground, online/offline, catch-up) in unit tests *and* a real
browser · offline launch keeps the session · session-expiry sign-out · status-bar sync · camera and location
wrappers against mocked plugins · tab bar, no horizontal overflow, ≥ 16 px inputs, ≥ 44 px tap targets on a
phone-sized touch browser · native config (URL scheme, permission strings, no cleartext) via `parity.test.ts`.

**Cannot be proven without a phone — run this by hand before each store submission:**

- [ ] iOS and Android: sign-in with Google (and the Android no-access-token gap, O5)
- [ ] Take a quest photo with the real camera; deny, then allow, camera and location permissions
- [ ] Spotify export: approve **and** cancel; confirm the app comes back to the trip with the right message
- [ ] Stripe portal from the app: change/cancel, confirm return and plan refresh (needs the backend deployed)
- [ ] `voyage://` link from a cold start and from the background
- [ ] Share a trip link; confirm it opens the public site, not `capacitor://localhost`
- [ ] Export calendar → system share sheet shows "Add to Calendar" / "Save to Files" (fix #5 is untested on device)
- [ ] Dark-mode toggle: status-bar icons stay readable; notch and home-indicator spacing on a notched phone
- [ ] Android hardware back button: goes back, and exits only from the first screen
- [ ] Airplane-mode launch, then reconnect

## 10. Known gaps in automated coverage

- No visual-regression or screenshot comparison tests.
- Only Chromium is run. WebKit (iOS Safari engine) and Firefox are not; the iOS-specific behaviours in §9 need a device.
- Live third-party flows (real Stripe checkout, Spotify OAuth, Google OAuth, Google Maps, MTA feed) are mocked or unconfigured.
- Google Maps UI (trip map, quest map) is only checked to *not crash* when the script fails to load.
- Load/performance and concurrency beyond the quota race are not tested.
- The large page components have no unit tests, only e2e (see §1).
- Accessibility is spot-checked (labels, alt text, keyboard login, `aria-current`), not audited with axe.

## 11. Progress log

Newest first. Add an entry when the test setup changes or a round of testing finds something.

### 2026-12-21 — test suite created, first full audit
- Added the three layers, CI workflow, the tests-changed guard, `scripts/test-all.sh`, this document, and
  testing rules in `CLAUDE.md`.
- Result: **992 tests, all passing** (incl. 23 documentation-budget tests added with the context system). 30 bugs fixed (§8), 13 open items recorded.
- Extracted `createApp()` from `index.ts` (no behaviour change) so the real app can be tested over HTTP.
- New code written for the fixes: `utils/{deepLink,shareLink,files,expenses}.ts`,
  `frontend/scripts/check-native-env.mjs`.
- Mutation check run: with the SSE broadcast disabled, 5 integration and 3 e2e tests failed as they should.
- Not done: nothing was committed; no device testing; WebKit/Firefox not run; branch protection not configured.

### 2026-12-21 — Saved places, phase 1
- Bug found by a new test before release: Instagram `/share/reel/X` links were read as a post by a user called "share".
- Mutation check: removing the redirect host check, the daily limit and the owner filter each made tests fail.

### 2026-12-21 — Saved places, phase 2
- Mutation check, five breaks at once: save owner filter, trip access filter, trip limit when an outing grows, public item allow-list, outings excluded from the trip count. The tests for each failed (6 in all).

### 2026-12-22 — Saved places, phase 3
- Mutation check, six breaks at once: the weekly claim, link signature, owner filter on trip review, area deletion on withdrawal, address confirmation, daily XP slot. Each was caught (7 tests failed).
- The e2e photo-upload stub now returns a different URL each time; a fixed one collided with the "photo already used" rule.

## 12. Process adjustments (how we test, and what we changed about it)

Record changes to *how* we test here, with the reason.

- **2026-12-21 — Always run new tests against a deliberately broken build.** Several tests passed on the first
  run for the wrong reason (an assertion too weak to notice a bare `\r`; a "broken JSON" case that never
  reached `JSON.parse`). A test that has never failed has not been shown to work. For critical paths, break the
  code, confirm red, restore.
- **2026-12-21 — Check the failure reason before trusting a fix.** Twice a failing test was the *test's* fault
  (`page.addInitScript` re-seeding a login on every navigation; a default parameter swallowing `undefined`).
  Read the screenshot/trace before editing the app.
- **2026-12-21 — Phone-sized e2e is a first-class project**, not an afterthought: it found the 15 px inputs.
- **2026-12-21 — Tests can't read real credentials** (`SKIP_DOTENV`) after one test run was found to have
  loaded the developer's `.env`.
- **2026-12-21 — Wait for lazy-loaded pages before measuring them.** Pages are code-split, so a query like
  `locator('input').evaluateAll(...)` right after `goto` can run before the form exists and see zero fields: the
  test then fails randomly, or worse, passes having checked nothing. Wait for a known element first. (Caught when
  the merged build failed once, then passed three times.)
- **2026-12-21 — Lessons for writing tests here:** `vi.resetModules()` duplicates React (don't re-import
  components after it); a mock class field named like an import breaks hoisting (`request`); Playwright's
  "stable" check can wait forever on elements mid-animation; the quest board's location filter applies on
  submit, not on typing; the trip workspace reads its tab from the hash only at load.
