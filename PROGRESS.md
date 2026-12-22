# Voyage — Progress Log

A running, date-stamped record of what's been built, why, and anything worth
remembering later. Newest entries first. See `CLAUDE.md` and `docs/ARCHITECTURE.md` for the technical
architecture overview — this file is the narrative of how it got that way. Entries from 2026-10 and
earlier are in `docs/archive/PROGRESS-through-2026-10.md`; read recent entries here, not the whole archive.

---

## 2026-12-22

### Saved places, phase 3: go and nudge
Places can be marked as been, and a photo that passes an AI check pays 10 XP (three a day, once per place, enforced by unique indexes). When a trip ends, Saved asks which places you reached and puts the rest back among ideas. An optional weekly email shows unplanned saves, near a rough area if the user separately allowed one; unproven addresses must confirm by link, every email has one-click unsubscribe, and turning off either choice deletes the area. The privacy page covers all of it. Details: D-034 and `docs/SAVED_PLACES.md`. **Known gaps:** the email is off until `WEEKLY_EMAIL_ENABLED` and a Render cron job are set; no real email was sent and no real photo judged; the camera was not tried on a device; app-store privacy forms need the rough area added.

## 2026-12-21

### Saved places, phase 2: plans and outings
Three or more unplanned saves in one area now become a suggestion: pick places and dates, review drafted days, then create. One day makes an outing (own section on Trips, outside the trip limit, at most 10 upcoming); longer makes a normal trip. Saves can also be added to a day of an existing trip, and "Near me" uses the device's location without sending it anywhere. Itinerary items link to the post for trip members; notes stay private, and the share page and Discover now build items from an allow-list so the post isn't public. Without AI the draft groups by distance. Details: D-033 and `docs/SAVED_PLACES.md`. **Known gaps:** AI drafts are only faked in tests, so real quality is unknown; town names are guessed from addresses; no device run; a planned save whose trip passed is not suggested again until phase 3 decides how.

### Saved places, phase 1: save and browse
Paste a TikTok or Instagram link (or a caption), confirm the places it names, and keep them in a private **Saved** tab as a list or map. Spec and owner decisions are in `docs/SAVED_PLACES.md`. Saves live in their own `SavedPlace` collection, one per place with every post that mentioned it. The caption comes from the public post page because the official oEmbed endpoints returned no caption; that is unofficial, so it is best effort, can be switched off (`LINK_READING_ENABLED=false`), and manual search always works. Haiku extracts the names with its own daily allowance, and a failed read costs nothing. The leaderboard moved under Quests to keep the phone bar at five tabs, and Profile's text wishlist was replaced by Saved. **Known gaps:** caption reading was tried on one real post per platform, never from Render; real AI extraction, Google matches and embeds are only faked in tests; Google photo cost unchecked; nothing run on a device. `migrateWishlist --write` must be run at deploy or old wishlists stay hidden.

### Test suite, audit fixes, CI, and a context system for new chats
Added automated tests at every level: backend unit and integration (Vitest, supertest, a real in-memory MongoDB), frontend unit and component (Vitest, Testing Library), and Playwright browser tests (new `e2e/` project) on a desktop and a phone-sized project against a throwaway stack with a fake Anthropic server. 992 tests, all passing; `scripts/test-all.sh` runs everything and `.github/workflows/ci.yml` runs it on every PR and push to `main`, with a check that app-code changes come with a test change. `createApp()` was extracted from `index.ts` so the real app can be driven over HTTP (no behaviour change). A read-through of the whole codebase, mobile conversion first, found 30 bugs that are fixed with regression tests (full list in `TESTING.md` §8). The important ones: the docs said to allow `http://localhost` for the Android app but its origin is `https://localhost` (every Android API call would have been blocked); the Share button copied `capacitor://localhost/...`; login inputs were 15px so iOS would zoom; an expired session left the app looking signed in; invalid Google tokens and malformed ids returned 500; trip updates skipped live notification; the password-reset cooldown leaked which emails exist. Test dependency `mongodb-memory-server-core` is used instead of the full package because the latter downloads a MongoDB binary at install time, which would slow every Render build.

Also set up the context system: `CLAUDE.md` is now short and loads `docs/STATUS.md`; `docs/ARCHITECTURE.md`, `DECISIONS.md` (31 numbered decisions), `DESIGN.md` and `MOBILE.md` are read on demand; older history moved to `docs/archive/`; `/wrap-up` refreshes it all at the end of a session, and `backend/src/test/docs.test.ts` fails if the always-loaded files outgrow their budgets or references break. **Known gaps:** nothing run on a real device; WebKit and Firefox not in the e2e run; 13 open findings (token revocation, per-IP login limit, pricing page vs enforced features, Android Google token, others) need decisions; CI is not yet a required check in GitHub branch protection; the workflow does not deploy.

---

## 2026-11-06

### App icon and splash screen
Generated the native icon and splash set from the existing brand mark (white "V" on `#0b76dd`,
from `favicon.svg`) with `@capacitor/assets`. Sources live in `frontend/assets/` (SVG plus
rendered PNG: full-bleed icon, transparent foreground and solid background for Android's
adaptive icon, and a plain blue splash with the V centered); `npm run assets` regenerates the
iOS and Android resources from them (it also deletes the PWA icons and web manifest the tool
emits, since the app isn't a PWA). The iOS icon has no alpha channel, as the App Store requires,
and the Android foreground stays inside the 66% safe zone. The dark-mode splash is the same as
the light one. Not yet seen on a device or simulator.

### Live-update reconnect and offline-safe sign-in
The trip page's SSE connection used to open once and never come back: each connection needs a
one-time token (EventSource can't send auth headers), so the browser's own auto-reconnect would
replay a spent token and fail, leaving live updates dead after any drop or backgrounding.
`hooks/useTripLiveUpdates.ts` now owns the connection: it fetches a fresh token per connect,
retries with exponential backoff plus jitter (1s to 30s), disconnects when the page/app is
backgrounded (`visibilitychange`, plus Capacitor `appStateChange` in the app) and reconnects on
return or when the network comes back, and refetches the trip once on every reconnect to catch
up on missed changes. It stops retrying on 401/403/404. Verified locally by killing and
restarting the backend with a trip open; no backend change was needed (it already sends
heartbeats). Still single-instance only.

Found while testing that `AuthContext` treated any `/api/auth/me` failure, including a plain
network error, as "signed out" and deleted the token, which on a phone means launching offline
logs you out. It now clears the session only on 401/403/404; otherwise it keeps the token, uses
a cached copy of the last profile (`trip_planner_user` in localStorage), and re-verifies when
the connection returns or the app is foregrounded. Tradeoff: while offline the profile may be
slightly stale. Not yet exercised on a device.

### Spotify and Stripe redirects in the native app
In the Capacitor app, Spotify playlist export and Stripe checkout/billing portal now open in the
system in-app browser (`openExternal` in `utils/native.ts`) instead of navigating the webview
away. Return trips use a `voyage://open?path=<in-app path>` deep link, registered in
`Info.plist` and as an Android intent filter, and handled by `NativeLinkHandler`, which closes
the browser and navigates (only to paths starting with a single `/`). Spotify's callback
redirects straight to the deep link when the export was started natively (a `native` flag in the
signed state JWT). Stripe requires https return URLs, so native checkouts return to a new
`/app-return` page that hands off to the app. `backend/src/lib/appLinks.ts` builds these URLs and
picks the web origin from `CLIENT_ORIGIN` while skipping `capacitor://localhost` and
`http://localhost`. The Subscription and playlist screens read the router's search params so a
deep link into an already-open page works, and the Subscription page refreshes the plan when the
in-app browser closes.

Tradeoff: buying a plan is hidden in the app by default (`canPurchaseHere`), because the app
stores generally require their own billing for digital subscriptions. Plans, the current plan
and "Manage billing" stay visible; `VITE_ENABLE_NATIVE_PURCHASES=true` re-enables Stripe
checkout in the app. Not yet run end to end on a device; the deep-link return from Safari View
Controller / Custom Tabs needs confirming on a real phone, and the backend must be deployed
first.

### Native camera and location for quests
In the Capacitor app, quest proof now uses the system "Take Photo / Choose from Library" sheet
(`@capacitor/camera`, via `utils/camera.ts`); the photo is downscaled to 1600px and orientation
-corrected before the existing Cloudinary upload. The "Find quests near me" filter gets the
device position through `utils/location.ts`, which uses `@capacitor/geolocation` in the app
(proper OS permission prompt) and the browser API on the web, with a typed `LocationError` so
the message can differ for denied, unavailable and unsupported. On the web both paths behave as
before. iOS gets camera, photo library and location usage descriptions in `Info.plist`;
Android gets coarse and fine location (no CAMERA permission, since capture goes through the
system camera app). The trip log, avatar and cover uploads still use file inputs, which the
native webviews already route to the camera and library. Not run on a device yet; the iOS
simulator has no camera, so "Take Photo" needs a real phone. Quest proof is still not checked
against where the photo was taken.

### Mobile app shell (Capacitor) and a phone-layout pass
The web app is now also packaged as an iOS and Android app with Capacitor, which wraps the
existing Vite build (`frontend/ios/`, `frontend/android/`, config in `capacitor.config.ts`,
app ID `app.voyagetravel.voyage`). The web build is untouched; `src/utils/native.ts` exposes
`isNative` and sets up the status bar, splash screen and Android back button only inside the
shell. `npm run cap:sync|cap:ios|cap:android` build and open the native projects. The native
build needs `VITE_API_URL=https://api.voyagetravel.app` and the origins
`capacitor://localhost,http://localhost` added to the backend's `CLIENT_ORIGIN`.

Google sign-in uses a new `useGoogleSignIn` hook: the existing popup on web, the native
account sheet (`@capgo/capacitor-social-login`) in the app. Both end in the same access token,
so `/api/auth/google` is unchanged. It needs an iOS and an Android OAuth client in Google
Cloud (`VITE_GOOGLE_IOS_CLIENT_ID`, plus the reversed iOS client ID as a URL scheme in
`Info.plist`). Known gap: on Android the plugin can return no access token; accepting the ID
token in the backend would be the fix if that shows up.

Layout: signed-in users get a bottom tab bar on screens up to 768px (Trips, Quests, Discover,
Ranks, Profile). Other fixes from a 390px visual pass: 16px inputs on touch devices (stops iOS
zooming on focus), a 44px drag handle with `touch-action: none`, notch-safe navbar and
overlays in the native shell, `dvh` heights, no sideways page scroll from the quest card fan,
filter chip rows that scroll horizontally, and itinerary reaction buttons on one row. The
quest board now renders 21 quests at a time with "Show more" (it was ~50,000px tall with all
112). Not yet checked on a real device or simulator; the drag handle size and notch spacing
only apply there.

---

## 2026-11-05

### Interest chips, and a fix for the empty quest map in dev
Quests now carry 1 to 4 interest chips from a fixed list of 15 (outdoors, food,
dating, friends, parties, fitness, music, arts, fashion, travel, learning,
nostalgia, wellness, giving, campus), defined in `backend/src/lib/interests.ts`
and mirrored in `questMeta.ts`. The board has a multi-select chip row with live
counts; a quest matches if it has any selected interest, with a "Match all"
toggle for two or more, and the filter combines with suit, difficulty, the map
and near-me. The selection lives in the URL (`?interests=...&match=all`) so a
filtered view is shareable. Tiles show their chips (clicking one toggles that
filter), the quest sheet lists them, and the create modal has a picker that
falls back to inferring chips from the text when left blank. New endpoint:
`PATCH /api/public-sidequests/:id/interests` for creators and admins (no UI yet).
Interests are inferred by keyword rules (`inferInterests`); the backfill script
`tagQuestInterests.ts` (dry run by default, `--write`, only touches untagged
quests unless `--retag`) has been run against production for all 332 quests, and
the new seed script tags what it inserts. The rules are approximate, so expect
some off tags. Separately, the quest map lost every pin under React StrictMode
(dev) because the clusterer library dropped its markers; `QuestMap` now owns its
markers and `@googlemaps/markerclusterer` directly (added as a dependency),
rebuilds them only when the pin set really changes, and tears them down
properly. Verified in a browser against real quest data in both dev and
production builds. **Known gaps:** no UI yet to edit a quest's interests after
creation, and cluster badges now use the library's default colors.

### Map pin popups and 200 college sidequests
Selecting a pin on the quest map now opens an info-window popup anchored to
the pin (quest, rank/XP, place, distance, Open quest and Directions) instead
of a card below the map. Added 200 official quests aimed at college students,
themed on current trends (in-person and double dating, daytime "darties" and
soft clubbing, run clubs, sober-curious socials, thrift and fit-check
culture, nostalgia and film cameras, Dubai chocolate, tier lists, RushTok,
study "lock-in"): 104 that work anywhere plus 96 pinned quests, 8 each near
UC Berkeley, UCLA, UCSD, UC Davis, UC Irvine, UC Santa Barbara, UC Santa
Cruz, UC Riverside, UC Merced, UW Seattle, NYU and Ohio State. Content lives
in `backend/src/scripts/data/` and is loaded by `seedCollegeTrendQuests.ts`
(dry run by default, `--write` to apply, idempotent, never deletes; it has
been run against the production database). Places are geocoded with
OpenStreetMap Nominatim and rejected if they land outside a per-campus radius,
which caught several bad lookups. House rules for the content: nothing
requires alcohol, nothing involves trespassing or risky stunts, and anything
involving other people assumes consent. **Known gaps:** the trend research
was thin for fall 2026 specifically, quest cover illustrations are picked by
keyword so a few may look slightly off, and the popup hasn't been checked
visually in a browser.

### Sidequest map, "near me", and place-specific quests
Quests can now be pinned to real places: a new `places` array (name, address,
lat/lng) on `PublicSidequest`, so a quest can be unpinned (works anywhere),
pinned to one spot ("Play Pickup Soccer Under Tokyo Tower"), or pinned to
several spots (the paper-map dare now lists seven cities instead of only
Tokyo). The board gets a Cards/Map toggle (clustered, suit-colored pins with a
quest card and Directions link) and a "Find quests near me" filter with a
radius picker (miles in en-US, km elsewhere) that sorts by distance and keeps
unpinned quests in a "Do these anywhere" group. The create-quest modal has a
Google Places search to pin places, `PATCH /api/public-sidequests/:id/places`
lets creators/admins edit pins, and the location search now matches place
names. `/sidequests` is now wrapped in `GoogleMapsProvider`. Distance and the
map filter run in the browser over the already-loaded quest list, matching how
the board works today; add a server-side geo query if the quest count grows
into the thousands. New `seedPlaceQuests.ts` (dry run by default, `--write` to
apply, idempotent, never deletes) geocodes with OpenStreetMap Nominatim, pins
11 existing seed quests and adds 19 official place-specific ones; it has been
run against the production database. **Known gaps:** only quests made by the
seed account were pinned (the other ~100 are location-free by design), user
quests can only be pinned through the create modal or the API, and the map UI
hasn't been checked visually in a browser.

### Sidequest cover photos and official quests
Quest creators can now upload a cover photo when creating a quest, and
creators and admins can change or remove it later from the quest sheet
(`PATCH /api/public-sidequests/:id/cover`). Quests made by the Voyage team
carry a new `official` flag and get an illustrated cover
(`QuestIllustration`) instead of suit art; only admins can choose a card rank
above the lowest when creating a quest. Quest covers no longer fall back to a
guessed Pexels stock photo, since a generic photo that doesn't match the
quest looked worse than none. The cover order is now the viewer's own proof
photo, the creator's cover, a public completion photo, then illustration or
suit art. The report queue preview for a quest now includes its cover.
**Deploy note:** run `backend/src/scripts/markOfficialSidequests.ts` once
after the backend deploys to flag the existing seeded quests as official
(non-destructive, only sets `official: true`); until then they show suit art.
The `coverImageUrl`/`official` type additions were already pushed earlier,
inside the payments ledger commit.

### Expense payments ledger (replaces per-share "settled")
Per-share Settle/Undo and the pair-level Settle up are gone. Balances are now
the netted shares between two people minus recorded payments, so a pair that
pays each other only the difference records just that amount instead of
leaving the other side's debt un-offset (the "I suddenly owe $35" bug). New
`payments` array on `Trip` (`POST /api/trips/:id/payments`, `DELETE
.../payments/:paymentId`; only the sender or receiver can record, and the
sender, receiver or recorder can delete). Balance rows get a **Record
payment** button prefilled with the full balance (editable for partial
payments), and a collapsible payment history lists who paid whom. Payment
names are resolved from member ids at render time rather than stored.
Legacy `settled` flags stay on splits but are ignored; run
`backend/src/scripts/migrateSettledToPayments.ts` (dry run by default,
`--write` to apply, idempotent) to convert them into one netted payment per
pair, which keeps every existing balance identical. **Deploy order:** migrate
first, then deploy, otherwise old settled shares show as unpaid. Already run
for the NYC Fall Break trip. **Known gaps:** no overpayment warning, payment
notes are supported by the API but not exposed in the UI, and the new UI
hasn't been checked visually in a browser. (Follow-up: the `$` amount input
styles were scoped to the add-expense form, so the payment form's field
rendered as a box inside a box; the rules now apply anywhere `.xf-prefixed`
is used.)
