# Status

**Rewrite this file at the end of every work session** (`/wrap-up`); don't append. Keep it under ~60 lines: it is loaded into every chat.
Last updated: **2026-12-22**.

## Where things stand

- `main` is the deployed branch (Vercel frontend, Render API). On 2026-12-21 the Capacitor mobile app work, the full test suite and the audit fixes were merged into it.
- All branches other than `main` are finished or stale: `individual-budgets` and `college-sidequests` were already in `main` under different commits (don't merge them: `individual-budgets` would delete ~16k lines).
- Tests: on `main` backend 503, frontend 327, e2e 139; on `feature/saved-places` 655, 386, 157. All passing. Run `scripts/test-all.sh`. CI: `.github/workflows/ci.yml`.

## In flight / just finished

- Mobile app (Capacitor): built, tested by automation, **not yet run on a device or simulator**, not in the stores. See `docs/MOBILE.md`.
- Saved places (TikTok/Instagram saves → plans): **phases 1 to 3 built on `feature/saved-places`, not merged or deployed**. See `docs/SAVED_PLACES.md`. At deploy: run `trialPostLinks` on Render with ~30 real links, then `migrateWishlist --write`. The weekly email stays off until its cron job is set up (steps in the spec). Next: phase 4 (share sheet), which needs the app running on real devices first.
- Context system (this folder's docs) set up 2026-12-21; use and maintain it (see CLAUDE.md).

## Do next (suggested, in order)

1. **Render has not picked up the 2026-12-21 merge.** Vercel did (verified). As of 23:08 UTC, 13+ minutes after the push, `api.voyagetravel.app` still ran the old backend (`POST /api/auth/google` with a bogus token gave 500; the new build gives 401). A clean install + build of `origin/main` succeeds, so the code isn't the cause: check the Render dashboard (is Auto-Deploy on for `main`? set to "After CI checks pass"? a failed build?). Then smoke-test: login, create a trip, open a share link, one AI chat message.
2. In GitHub, make the CI jobs required checks on `main` (branch protection) so red CI blocks merging.
3. Run the device checklist (`TESTING.md` §9) on a real iPhone and Android phone; first set Render's `CLIENT_ORIGIN` to include `capacitor://localhost,https://localhost`.
4. Decide the open items in `TESTING.md` §8 (O1-O5): token revocation, login rate-limit keying, pricing page vs enforced features, Android Google token gap.
5. Work through `LAUNCH_CHECKLIST.md` (live Stripe, Google OAuth publishing, Spotify quota, `REQUIRE_EMAIL_OTP`, DMCA agent, legal review).

## Things a new session should know

- Preferences: the user sometimes works in **learn mode** (they write the code; never paste code to copy). Check which mode they named. Big visual changes go in approved phases.
- Nothing here is deployed by CI; merging to `main` is what triggers Render/Vercel.
- Untracked-on-purpose: `.agents/`, `.playwright-mcp/`, `skills-lock.json`, `.claude/settings.local.json`, the Xcode workspace files under `frontend/ios`.
- `frontend/tsconfig.tsbuildinfo` is a tracked build artifact that changes on every build; don't commit it.
- `README.md` is user-facing; `CLAUDE.md` + `docs/` are for the assistant.

## Open questions for the user

- Branch cleanup: delete the stale/merged remote branches?
- Should the app stores' billing rule (D-026) be handled by hiding purchases, or by adding native billing?
