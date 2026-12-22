# Saved places (spec)

**Status: phases 1 (save and browse), 2 (plan) and 3 (go and nudge) built 2026-12-22 on `feature/saved-places`; phase 4 (share sheet) not started.** Read this before building any part of it; update it when a decision changes.
"Decided" = the owner chose it in the design interview. "Default" = Claude's proposal to fill a gap; fine to build, easy to change.

## Goal

People save TikToks and Instagram posts about places and never go. Voyage turns those saves into plans.
The product is the push from saved to gone; saving links alone is a crowded market (Roamy, ReelTravel, PlanPin and others).
**Success = saves that end up in a trip or marked as been**, not the number of saves.

## Decided

| Topic | Decision |
|---|---|
| Core push | Group saves by area and offer a ready-made day or trip |
| Place type | Both: nearby saves become outings, faraway saves become trips |
| Saving | Paste a link first (web and app). Share sheet is a later phase, using the same endpoint |
| Finding the place | AI reads the caption, Google Places finds matches, **the user confirms**. Manual search if nothing is found |
| Reading captions | Owner accepts reading public post pages, knowing it is unofficial (2026-12-21) |
| Posts with several places | List all, all ticked; the user unticks. Each place is its own save, linked to the same post |
| Navigation | New tab, named **Saved** (final). Ranks moves inside Quests, so the bar stays at five |
| Outings | A normal one-day trip marked as an outing, **not counted** in the trip limit. Shown on the Trips page in their own section |
| AI limits | Link reading has its own daily allowance, separate from the AI limit. Manual saving still works at the limit |
| Sharing | Saves are private. Adding one to a trip shows it to that trip's members, who can add their own |
| Nearby | Current device location; no home city setting |
| Nudges | Cards in Saved plus an optional weekly email. No push notifications |
| Email consent | Ask yes/no on the first save |
| Email location | Remember the last rough area (about 10 km), with consent |
| "Plan this" | User picks dates and saves, AI spreads them over days, user reviews **before** anything is created |
| After going | One tap marks it as been, photo optional. Small XP only with an approved photo, with a daily cap |
| Card | Google Places photo and a TikTok/Instagram badge; tapping plays the post in the official embed |
| Old wishlist | Profile's text wishlist moves into Saved as ideas without a pin; the Profile section goes away |

## Flows

1. **Save.** Paste link → place suggestions → confirm → saved. First save also asks about the weekly email and, separately, the rough area.
2. **Nothing found.** Say so plainly; offer place search, pasting the caption, or saving as an unpinned idea. Never lose the link.
3. **Browse.** List and map; filters: near me, area, want to go / been. Without location permission everything works except near me.
4. **Suggest.** "6 saves in Lisbon. Start a trip?" / "3 saves near you. Go this weekend?" Dismissing a suggestion hides it for a while.
5. **Plan.** Pick saves and dates → draft days → edit → create. Or add a save to a chosen day of an existing trip.
6. **Go.** Mark as been, with an optional photo. Undo is possible, but XP is never paid twice for one save.

## What the platforms allow (tested 2026-12-21, very small sample)

- TikTok oEmbed (2 videos): no login needed, returned only the player embed. No caption, creator or thumbnail, although TikTok's docs show them.
- Instagram oEmbed (1 post): no token needed since June 2026, returned only the embed. Meta removed creator and thumbnail fields in 2025.
- The public pages did contain the caption (TikTok: `desc` in the page data; Instagram: `og:description`), one post each.
- Reading those pages is **unofficial**: it may break, be blocked from Render's servers, or conflict with platform terms. **Not tested from Render.**
- So: use the official embed for playback, treat caption reading as best effort, keep it behind an env switch, and don't store the creator's images.

## Technical design (defaults)

**Data.** New `SavedPlace` collection, not embedded in `User`:
`userId`, `source` {platform, canonicalUrl, postId}, `status` (want | been), `name`, `address`, `lat`, `lng`, `googlePlaceId`, `category`, `note`,
`tripIds[]`, `beenAt`, `proofPhotoUrl`, `xpAwardedAt`, timestamps. Place fields are optional (unpinned ideas).
Prevent duplicates per user on post + place, and warn when the same place arrives from another post.

**API.** `/api/saved-places`: list, create, update, delete; `POST /extract` (link or pasted caption → place names and cities);
`POST /plan-draft` (returns a draft, saves nothing). Every query filters by `userId`; others get 404 (D-002).

**Reading links.** Accept only TikTok and Instagram hosts, including short links; check the host again on every redirect; https only; short timeout, size cap.
Never fetch any other URL a user supplies. Captions are untrusted text: validate the model's output with zod and give that call no tools.

**Places.** The browser runs the Google Places lookup on the extracted names, as quests do (D-017); extend `PlacePicker` to return the place id.
Store the place id, not photos. **Check Google's current storage and photo rules and pricing before building.**

**AI.** Haiku for extraction and drafting (D-007). Extraction needs its own atomic counter in `aiQuota.ts` (same pattern as D-006).
Validate the link and fetch the caption before spending any allowance; a failed read costs nothing. Drafting uses the normal AI limit.

**Outings.** `Trip.isOuting`, set by the server only when start and end dates match. `checkTripQuota` skips outings.
Making an outing longer than a day turns it into a trip and must pass the trip limit, or the limit can be bypassed.

**Trip items.** Add an optional source link to itinerary items so members can open the post. Decide explicitly whether public share pages show it (D-009).

**Weekly email.** An idempotent script run by a scheduler (Render cron job), not a timer in the API process. Nothing is scheduled in the backend today.
One-click unsubscribe in every email. Skip users with nothing useful to show. Record the last send so nobody gets it twice.
If no rough area is stored, feature the biggest group of saves instead of "near you".

**Rough area.** Round in the browser before sending, so the server never receives the exact position. Keep only the latest value.
Consent is separate from the email choice; withdrawing it deletes the value. Update `PrivacyPage` and the store privacy forms.

**Also update.** `deleteAccount` must delete saves and the rough area. Wishlist migration is a script, dry run by default, that never deletes (D-018).

## Default numbers

| Setting | Value |
|---|---|
| Link reads per day | Free 10, Explorer 30, Pro 100, Globetrotter 200 |
| Nearby | Within 50 km |
| Suggestion | 3 or more saves in one area |
| Open outings per user | 10, to prevent abuse |
| Been XP | 10 XP, at most 3 a day (check it stays below a rank J quest) |
| Rough area expires | 60 days after the last update |
| Weekly email | Thursday |

## Build order

1. **Save and browse:** model, API, paste, confirm, manual search, Saved tab, Ranks move, wishlist migration, account deletion.
2. **Plan:** near me, area suggestions, outings, draft and review, add to an existing trip.
3. **Go and nudge:** been, photo and XP, rough area, weekly email, privacy page.
4. **Share sheet:** Android share target and iOS Share Extension. Needs the app running on real devices first (`docs/MOBILE.md`).

Before phase 1, run a **spike**: read about 30 real place posts from Render, half TikTok and half Instagram. Record how many captions load and how many name the place.
If few do, lead with place search and pasted captions instead of promising automatic detection.

## Phase 1 as built: differences from the design

- One save per place, holding several posts, instead of one save per post and place. A second post about the same place is added to it.
- The first-save questions (weekly email, rough area) wait for phase 3, because there is no email to agree to yet.
- The text filter matches name, address and note.
- Voyage identifies itself honestly (`VoyageLinkPreview`) when reading a page. It never poses as a browser or another company's crawler.
- Every card photo is a Google Places lookup, loaded only near the screen and cached in memory. Check the cost before launch.
- Trial: `node dist/scripts/trialPostLinks.js links.txt` on Render. **Not run yet.**
- Wishlist: `migrateWishlist` (dry run by default) must be run at deploy, because the Profile section is already gone.

## Phase 2 as built: differences from the design

- No `tripIds` on a save: "Planned in" is read from trips (D-033). A planned save is left out of suggestions, but can still be planned again from its card.
- Routes: `POST /plan-draft` (saves nothing), `/plan` (creates the reviewed trip or outing), `/add-to-trip`. At most 20 places and 30 days per plan.
- A single place skips the AI. If the AI limit is reached or it fails, places are grouped by distance instead of showing an error.
- Notes are never copied into a trip, because trips can be shared. The post link is, for members only.
- Areas are worked out in the browser (`utils/areas.ts`), within 50 km of the oldest save in the area. The town name is guessed from the address and only pre-fills fields the user can edit.
- "Near me" keeps the position in memory only. The "near you" suggestion appears after it is tapped, never by asking for location on load.
- "Not now" hides a suggestion for 14 days, on that device.

## Phase 3 as built: differences from the design

- When a planned trip is over, Saved asks "did you make it?" with every place ticked. Unticked places become ideas again.
- A photo needs a pinned place marked as been, and uses one normal AI request. An approved photo replaces Google's on the card (and saves that lookup). XP survives undoing "been" but is never paid again for that place.
- The email question is a card on the Saved page once something is saved, not a pop-up on the first save. The rough-area question follows only after a yes to the email.
- People whose address was never proven get a confirmation email first. With `REQUIRE_EMAIL_OTP` off, that is everyone who signed up with email and password.
- The email shows up to 3 unplanned, pinned saves: near the rough area if there is one, otherwise from the biggest area. It rotates weekly, and is skipped when there is nothing to show.
- The feature is **off until `WEEKLY_EMAIL_ENABLED=true`**, because the weekly job is also what deletes rough areas after 60 days.

**To switch the email on:** set `WEEKLY_EMAIL_ENABLED=true`, `API_PUBLIC_URL` and `MAIL_POSTAL_ADDRESS` on Render; add a Render cron job with the same env vars, schedule `0 16 * * 4` (Thursday 16:00 UTC), command `node dist/scripts/sendWeeklyEmails.js --write`. Without `--write` it is a dry run.

## Tests

- Unit: link parsing (short links, lookalike hosts, redirects), extraction output, area grouping, location rounding.
- API: ownership, allowance (including parallel requests), a failed read costs nothing, outing limit bypass, XP paid once, account deletion, email sent once.
- E2E: paste → confirm → saved; reading fails → manual save; plan → review → outing; five tabs on a phone.
- TikTok, Instagram, Google and Anthropic are always faked. The share sheet and location prompts need a real device.

## Not in the first version

Friends list, shared lists, push notifications, watching or transcribing video, importing a whole TikTok or Instagram saved folder, other platforms.
