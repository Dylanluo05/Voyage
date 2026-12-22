# Design decisions

Why Voyage is built the way it is. **Read the index, then open only the entries that touch what you are changing.**
Before reversing or working around something here, say so to the user first: most of these were deliberate.

How to add one: next free `D-NNN`, newest at the bottom of its section, **at most ~6 lines**: *Decision*, *Why*,
*Consequence/limit*. If a decision is replaced, don't delete it: set `Status: superseded by D-NNN` and add the new one.
Sources: `PROGRESS.md` (history), `docs/archive/` (older history), git log. Dates are when it was decided or shipped.

## Index

| ID | Decision | Area |
|---|---|---|
| D-001 | Trip is one aggregate document | Data |
| D-002 | Access control is a query filter; others get 404 | Security |
| D-003 | JWT bearer tokens in localStorage, 7 days, not revocable | Auth |
| D-004 | Email ownership is tracked (`emailVerified`) | Auth |
| D-005 | Live updates via SSE with one-time tokens, single instance | Realtime |
| D-006 | Every AI call goes through one atomic quota check | AI/Billing |
| D-007 | Model choice: Sonnet for chat, Haiku for everything cheap | AI |
| D-008 | Photos: browser → Cloudinary, only URLs stored, allow-listed | Media |
| D-009 | Public views are allow-lists, never the raw document | Security |
| D-010 | Billing is optional; the webhook is the source of truth for plans | Billing |
| D-011 | Expense balances = netted shares − payment ledger | Expenses |
| D-012 | Expense splits are stored as final per-person amounts | Expenses |
| D-013 | Quests are a card game: suit = category, rank = difficulty | Quests |
| D-014 | User-made quests are always rank J, max 5/day | Quests |
| D-015 | AI judges quest photos leniently; humans can overrule | Quests |
| D-016 | Quest content rules and interest chips | Quests |
| D-017 | Quest places and "near me" run in the browser | Quests |
| D-018 | Seed/migration scripts: dry run by default, idempotent, never delete | Ops |
| D-019 | Admins are `ADMIN_EMAILS`; moderation via reports queue | Admin |
| D-020 | Account deletion never locks a user in | Privacy |
| D-021 | Hosting: Vercel + Render (paid, no cold start) + Atlas | Ops |
| D-022 | Sentry and Plausible are opt-in; email via Resend | Ops |
| D-023 | Visual direction: fixaplan-style, one accent, no AI-slop | UI |
| D-024 | Mobile = Capacitor around the same web build | Mobile |
| D-025 | External flows use the in-app browser + `voyage://` return | Mobile |
| D-026 | Native apps hide plan purchases by default | Mobile |
| D-027 | The app tolerates being offline; only 401/403/404 sign you out | Mobile |
| D-028 | CORS: website first, then the native origins | Mobile/Ops |
| D-029 | Links meant for other people use the public site URL | Mobile |
| D-030 | Testing: real DB, fake externals, CI as the gate, tests move with code | Testing |
| D-031 | Context system: small always-loaded docs, rest on demand | Process |
| D-032 | Saved places: turn TikTok/Instagram saves into plans | Product |
| D-033 | Plans from Saved: outings, and what trip members see | Product |
| D-034 | Visits pay small XP once; the weekly email is double opt-in | Product |

## Data and security

### D-001 Trip is one aggregate document
*2026-05.* Items, groups, playlist, log, hotels, flights, expenses, payments, day anchors and collaborators are embedded in `Trip`.
Why: a small collaborative document that is read and edited as a whole, with simple access control and a post-save hook that
fans out live updates. Consequence: read-modify-write of the whole trip (lost updates are possible under heavy concurrent
edits), 16 MB ceiling, so there are caps (500 items, 200 log photos, 200 playlist tracks). Split into collections only if these bite.

### D-002 Access control is a query filter; others get 404
`{ _id, $or: [{ owner }, { collaborators }] }` on every trip query rather than middleware. Non-members receive 404, not 403, so a
trip's existence isn't revealed. Owner-only actions (delete, invite, remove, publish) filter on `owner` instead.

### D-003 JWT bearer tokens in localStorage, 7 days, not revocable
Simple and works the same for web and the native WebView. Cost: a token stays valid until it expires (after password reset, etc.).
Fixing it needs a token-version field on `User` (open item O1 in `TESTING.md`). Don't move to cookies without revisiting the native app.

### D-004 Email ownership is tracked
*2026-10-22.* `User.emailVerified`: false for plain signups (unproven), true via OTP, Google or reset. Unverified signups don't inherit
pending trip invites; linking Google to an unverified account drops its password so a squatter loses access. `REQUIRE_EMAIL_OTP` is a
flag and is **off** until emailed codes are confirmed to reach real users (Resend domain is verified; owner checklist item).

### D-005 Live updates via SSE with one-time tokens; single instance
*2026-05; client rework 2026-11-06.* `EventSource` can't send headers, so the client first `POST`s for a 30-second one-time token, then opens
the stream. State is in memory, so this only works on **one** backend instance (Redis pub/sub if that changes). Because tokens are
single-use, the browser's auto-reconnect can't work: `useTripLiveUpdates` fetches a fresh token per attempt, backs off (1→30 s + jitter),
pauses in the background, reconnects on `online`/foreground, and refetches the trip on every *re*connect to catch up.
Any `trip.save()` notifies; `findOneAndUpdate` does **not**, so mutate-and-save the document when collaborators should see it.

### D-009 Public views are allow-lists
*2026-10-22.* Share page, Discover and quest responses are built from named fields (`getPublicTrip`, `sidequestView`), never by returning the
document. Budgets, expenses, bookings, emails and other people's private photos must not reach an anonymous viewer. Add new fields deliberately.

## AI and billing

### D-006 Every AI call goes through one atomic quota check
`checkAndIncrementQuota()` does check-and-increment in a single `findOneAndUpdate` (a race here let parallel requests exceed the limit; fixed
2026-10). Plans in `TIER_CONFIG` (free 5/day & 3 trips · explorer 30 & 15 · pro 100 & ∞ · globetrotter 500 & ∞). Validate input *before* spending
quota. Quest-photo attempts share the same quota as chat (product decision). Admins bypass. The pricing page copy is guarded by a test.

### D-007 Sonnet for chat, Haiku for everything cheap
Chat agent: `claude-sonnet-4-6`. Booking import, vibe playlists, quest photo verification: `claude-haiku-4-5-20251001`. Costs are logged
(`AiCostLog`) and priced in `lib/aiCost.ts` (unknown models price at $0, so add new ones there). IDs are hard-coded; confirm they still resolve.

### D-010 Billing is optional; the webhook decides plans
Stripe is skipped cleanly when unconfigured. The webhook route is mounted before `express.json()` (needs the raw body). A plan changes only via
webhook (`checkout.session.completed`, `subscription.updated/deleted`), never from the browser's return trip. Subscribed users manage via the portal.

## Media

### D-008 Photos go browser → Cloudinary; only URLs are stored
*2026-10-22.* Unsigned preset in `frontend/src/utils/image.ts`; images are compressed client-side first. The API accepts only URLs under the
Voyage Cloudinary account (`uploadedPhotoUrl`), which also keeps the vision call from fetching arbitrary URLs. Base64-in-Mongo was removed
(legacy trips may still hold some). Stock photos (Pexels) are fetched server-side; the quest board does **not** fall back to a guessed stock photo.

## Expenses

### D-011 Balances = netted shares − a payment ledger
*2026-10-27.* The per-share "settled" flag is gone: for each pair, netted shares minus recorded `payments`. Fixes "I suddenly owe $35" when two
people paid each other only the difference. Legacy `settled` flags are ignored (migration script converts them). Names are resolved from member
ids at render time, not stored on payments. Logic lives in `frontend/src/utils/expenses.ts` and is unit-tested.

### D-012 Splits are stored as final per-person amounts
Only the final amounts are saved, not subtotal/tax/tip, so editing reopens in Custom mode. Custom splits spread tax and tip in proportion to
each person's subtotal; rounding drift goes to the largest share (equal splits: leftover cents to the first people), so shares always sum
exactly. Server validates payer/splits are members, unique, and sum to the total within a cent per person.

## Quests (the sidequest game)

### D-013 Quests are a card game
Suit = category, rank = difficulty (J/Q/K/A); XP = base × suit multiplier, computed on the server. Eight player ranks, leaderboard, trophies.
Quest-board UI is a deck/"quest board" layout; see `docs/DESIGN.md` for the look.

### D-014 User-made quests are always rank J, max 5 per day
Stops people minting high-XP quests to farm points. Only admins can pick a higher rank. `official` marks Voyage-made quests (illustrated covers).

### D-015 AI judges photos leniently; humans can overrule
Haiku vision answers YES/NO ("be lenient"). A NO saves the photo as a private review request; the creator or an admin approves/declines. Both
paths pay through one atomic `recordCompletion()` so nothing pays twice. Each attempt costs AI quota and counts toward a 10/day cap, with a 60 s
per-quest cooldown (in memory). Photos can't be reused across quests. Admins may complete quests they created.

### D-016 Quest content rules and interest chips
Nothing requires alcohol, nothing involves trespassing or risky stunts, anything involving other people assumes consent. Each quest carries 1-4 of
15 fixed interests (`backend/src/lib/interests.ts`, mirrored in `questMeta.ts`; a test enforces they match), inferred by keyword if not chosen.

### D-017 Places and "near me" run in the browser
Quests may be pinned to real places (Google Places picker; seeded ones geocoded with Nominatim and rejected outside a campus radius). Distance and
the map filter run client-side over the loaded list; add a server-side geo query if quests reach the thousands. The board paginates 21 at a time.

## Operations and privacy

### D-018 Scripts: dry run by default, idempotent, never delete
Seed/migration scripts under `backend/src/scripts/` take `--write` to apply, can be re-run safely, and don't remove data. Several have been run against production.

### D-019 Admins are `ADMIN_EMAILS`; moderation is a reports queue
Admin = email in `ADMIN_EMAILS` (case-insensitive since 2026-12-21), with quota bypass, an admin dashboard (MRR is estimated from plan counts, no live
Stripe calls) and `/admin/reports`, where reported trips/quests/photos/comments can be removed or dismissed. Not every user content type is reportable yet.

### D-020 Account deletion never locks a user in
Owned trips are deleted; shared ones just drop the member; quest traces are pruned. The Stripe subscription is cancelled best-effort and deletion
proceeds even if that fails (so a user can be deleted yet still billed; accepted, consider alerting). Cloudinary files are not removed.

### D-021 Hosting: Vercel + Render + Atlas
Frontend on Vercel (SPA rewrite, COOP header for Google popup, a function `frontend/api/share-meta.js` for link previews); API on Render at
`api.voyagetravel.app` on the **paid** instance (the free tier spun down and caused 30-60 s logins, 2026-10-04); MongoDB Atlas; DNS on Cloudflare; canonical host is `www`.
Deploys are not part of CI (the workflow is the test gate only).

### D-022 Observability and email
Sentry (both sides) and Plausible (cookieless) are opt-in by env var and do nothing when unset. Email goes through Resend with a shared branded template;
failures are logged, never block the request. `MAIL_FROM` must be on the verified domain or invites silently fail for non-owners.

## UI

### D-023 Visual direction: fixaplan-style
*2026-09-21.* The wishlabs/purple-glass/illustrated-hero direction was scrapped as generic. Current: black/white, one blue accent, Switzer, pill buttons,
one idea per section. Rules for new UI are in `docs/DESIGN.md`. Work was done in checkpointed phases with user approval between each; keep that rhythm for big visual changes.

## Mobile

### D-024 Mobile = Capacitor around the same web build
*2026-11-06.* One codebase: the Vite build is wrapped for iOS and Android (`app.voyagetravel.voyage`), with native plugins only where the web falls
short (Google sign-in, camera, geolocation, in-app browser, status bar, splash). `utils/native.ts` exposes `isNative`; web behaviour is untouched. Details: `docs/MOBILE.md`.

### D-025 External flows use the in-app browser and a `voyage://` return
Stripe and Spotify open in SFSafariViewController/Custom Tabs and come back via `voyage://open?path=…` (`NativeLinkHandler`). Stripe requires https return URLs, so native
checkouts return to `/app-return`, which hands off to the app. Only paths starting with a single `/` are followed (no open redirects). Errors return to the same place the flow started.

### D-026 Native apps hide plan purchases by default
App-store rules generally require their own billing for digital subscriptions. `canPurchaseHere` hides Upgrade buttons in the app (plans, current plan and "Manage billing" remain);
`VITE_ENABLE_NATIVE_PURCHASES=true` re-enables Stripe checkout. Revisit before submitting to the stores.

### D-027 The app tolerates being offline
Launching with no signal must not log you out: only 401/403/404 from `/auth/me` clear the session; otherwise a cached profile is used and re-verified on reconnect/foreground.
A 401 mid-session (token expired while the phone app was suspended) signs the user out via an event from `apiFetch`.

### D-028 CORS: website first, then the native origins
`CLIENT_ORIGIN` = `https://www…,capacitor://localhost,https://localhost`. iOS WebView origin is `capacitor://localhost`; **Android is `https://localhost`** (Capacitor 6+ default; do not set
`androidScheme: http` without updating this). `env.clientOrigin` = first non-native entry, used for emails and redirects.

### D-029 Links meant for other people use the public site URL
Inside the app `window.location.origin` is `capacitor://localhost`, which is useless to a recipient, so share links use `VITE_WEB_URL` (default `https://voyagetravel.app`) via `utils/shareLink.ts`.

## Process

### D-030 Testing: real DB, fake externals, CI as the gate
*2026-12-21.* Integration tests run the real Express app on a real (in-memory) MongoDB; Anthropic, Stripe, Spotify, Google, email and the network are mocked or faked; e2e (Playwright) runs desktop and a
phone-sized project against a throwaway stack. A change to application code must change a test (CI check). `[skip-test-check]` is the escape hatch. Tests never read the real `.env`. See `TESTING.md`.

### D-031 Context system: small always-loaded docs, the rest on demand
*2026-12-21.* `CLAUDE.md` (lean) + `docs/STATUS.md` (rewritten each session) are always loaded; architecture, decisions, design, mobile and testing docs are read only when relevant; history lives in
`PROGRESS.md` (recent) and `docs/archive/` (old). Size budgets are enforced by `backend/src/test/docs.test.ts`. End each work session with `/wrap-up`.

## Product

### D-032 Saved places: turn TikTok/Instagram saves into plans
*2026-12-21, first phase built.* The goal is getting people to go, not collecting links. AI suggests the place and the user confirms, because captions can only be read
unofficially and often won't name it. Saves are private; outings are one-day trips outside the trip limit; link reading has its own allowance, so saving doesn't use up trip chat.
Nearby uses the device's location; only a rough area is stored, with consent, for the weekly email. Full spec: `docs/SAVED_PLACES.md`.

### D-033 Plans from Saved: outings, and what trip members see
*2026-12-21.* A one-day plan from Saved is a `Trip` with `isOuting`, set only by the server, outside the trip limit but capped at 10 upcoming. Stretching it past a day needs room in the owner's trip limit.
Items keep the source post for members; the private note is never copied, and share pages and Discover omit the post and the save's id (`PUBLIC_ITEM_FIELDS`, D-009).
"Planned in" is read from trips' `items.savedPlaceId`, not stored on the save, so deleting a trip or item can't leave it stale. Drafting never dead-ends: without AI it groups by distance.

### D-034 Visits pay small XP once; the weekly email is double opt-in
*2026-12-22.* A photo that passes a lenient Haiku check pays 10 XP, max 3 a day. `PlaceReward`'s unique indexes (place, photo, daily slot) are the rule, and it outlives the save, so deleting and re-saving can't pay twice.
After a trip ends Saved asks "did you make it?"; places not reached become ideas again (`missedTripIds`). Weekly email: unproven addresses confirm by link first, because sign-up doesn't prove ownership (D-004).
The rough area (rounded to 0.1 degrees in the browser and again on the server) needs separate consent and is deleted when either consent ends. Email links are signed, never expire, and act only on POST.
