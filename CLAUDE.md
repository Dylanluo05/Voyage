# CLAUDE.md

Guidance for Claude Code in this repo. **Keep this file short** (it is loaded into every chat; a test enforces the size). Detail lives in `docs/`; read it on demand.

Voyage: collaborative trip planner (itinerary, live collaboration, expenses, AI assistant) plus a card-game "sidequest" system (photo-verified real-world dares that earn XP). Web app on Vercel, API on Render, iOS/Android apps via Capacitor.

@docs/STATUS.md

## Work modes

The user names one; follow it until told to switch. If none is named, ask or infer from the request.

- **build mode**: plan and build end to end; make reasonable decisions and keep going.
- **test mode**: debug, test and validate; find and fix bugs, run the suite, verify. No new features unless a fix needs one.
- **learn mode**: the user writes the code; you teach concepts and review. **Never paste code for them to copy.**

## Where to read what (don't read it all)

| Read | When |
|---|---|
| `docs/STATUS.md` | (auto-loaded) current state, next steps, open questions |
| `docs/ARCHITECTURE.md` | before touching backend/frontend structure, auth, SSE, AI, billing, deploys, env vars |
| `docs/DECISIONS.md` | read its index first; open an entry before changing or working around something deliberate (D-NNN) |
| `docs/DESIGN.md` | before any UI/copy/CSS change |
| `docs/MOBILE.md` | anything touching Capacitor, deep links, native plugins, phone layout |
| `docs/SAVED_PLACES.md` | before touching Saved (TikTok/Instagram links → plans): spec, what's built, what's next |
| `TESTING.md` | before writing/fixing tests; has the feature→test map, bug log, checklists |
| `PROGRESS.md` | recent history (newest first). Read the top, never the whole file. Older: `docs/archive/` |
| `LAUNCH_CHECKLIST.md` | owner-only pre-launch tasks |

Prefer `grep`/targeted reads over loading whole docs. `README.md` is for humans.

## Repo shape

Three independent npm projects, no root `package.json`; run commands inside each.
`backend/` (Express + TypeScript + Mongoose, port 4000; `src/app.ts` = `createApp()`, `src/index.ts` = listen) ·
`frontend/` (Vite + React 18 + react-router v6, port 5173; Capacitor in `ios/` `android/`) ·
`e2e/` (Playwright, ports 4100/5174) · `scripts/` (`test-all.sh`, `check-tests-updated.sh`) · `.github/workflows/ci.yml`.

## Commands

- backend: `npm run dev` (**kills whatever is on port 4000 first**) · `build` · `start` · `typecheck` · `test` (`test:watch`, `test:coverage`). One-off scripts: `npx ts-node src/scripts/<name>.ts` (dry run unless `--write`).
- frontend: `npm run dev` · `build` (`tsc -b && vite build`) · `typecheck` · `test` · `cap:sync|cap:ios|cap:android` (sync refuses a missing/localhost/non-https `VITE_API_URL`; `CAP_ALLOW_LOCAL_API=1` overrides) · `assets`.
- e2e: `npm test` (`test:mobile`, `test:ui`, `report`); first time `npx playwright install chromium`.
- Everything CI runs: `scripts/test-all.sh` (`--fast` skips e2e). No ESLint; strict TypeScript everywhere, tests included.

## Architecture in brief (full version: `docs/ARCHITECTURE.md`)

- `SavedPlace` (private saves from TikTok/Instagram links) is its own collection. Otherwise three models hold nearly everything: `Trip` (one big aggregate with embedded items/groups/expenses/payments/…; a post-save hook pushes SSE), `User` (profile, `aiUsage` plan + daily counter, `xp`), `PublicSidequest` (quests, claims, completions, reviews).
- Auth: JWT bearer in `localStorage`. Trip access is a query filter (`owner` or `collaborators`); non-members get 404. Public data is built as allow-lists.
- Live updates: SSE with one-time tokens, in memory, **single backend instance**. Mutate-and-`save()` to notify collaborators (`findOneAndUpdate` does not).
- **Every AI call goes through `checkAndIncrementQuota()`**, after validating input. Errors: throw `HttpError(status, msg)` or let zod/Mongoose errors propagate.
- Stripe optional (webhook uses the raw body, mounted before `express.json()`); photos upload browser→Cloudinary, only URLs stored; Sentry/Plausible opt-in.
- `CLIENT_ORIGIN`: website **first**, then `capacitor://localhost,https://localhost` for the apps. Tests/e2e never read `backend/.env` (`SKIP_DOTENV=1`).

## Testing rules (every mode)

1. **Tests change with the code.** New feature → tests at the lowest layer that proves it (+ e2e for a user journey). Changed behaviour → update the old tests, don't delete them. Bug fix → a test that fails first, then the fix. CI fails a PR that changes app code without a test change (`[skip-test-check]` in the title if truly none needed).
2. **Keep `TESTING.md` current** (coverage map §6, bug log §8, progress log §11, process §12).
3. **A rule that lives in two places gets a drift guard** in `backend/src/test/parity.test.ts`.
4. **Prove a new test can fail** before trusting it; read failures (several early ones were bad tests).
5. **No real services or secrets in tests.** Mock or fake them.
6. **Mobile-only behaviour can't be proven in CI**: say plainly what was and wasn't checked on a device.
7. **Report faithfully**: which suites ran, counts, anything skipped or failing.

## Context hygiene (how we keep chats cheap and well-informed)

- **Start:** `docs/STATUS.md` is already loaded. Read other docs only per the table above. Don't re-derive decisions: check `docs/DECISIONS.md`.
- **During:** when you make a non-obvious design choice, or the user states a preference/rule, record it (a `D-NNN` entry, or `docs/DESIGN.md` for UI rules) before finishing.
- **End of a work session (or when asked): run `/wrap-up`.** It rewrites `docs/STATUS.md`, adds decisions, adds a dated `PROGRESS.md` entry (short paragraph with tradeoffs and known gaps; the user must have asked to commit) and updates `TESTING.md`.
- **Budgets (enforced by `backend/src/test/docs.test.ts`):** this file ≤ 120 lines / 9 KB; `docs/STATUS.md` ≤ 70 lines; `PROGRESS.md` ≤ 20 KB (move older entries to `docs/archive/`); decision entries stay short; every doc in `docs/` is listed above.
- Put detail in the on-demand docs, not here. If this file grows, move content out.
- Auto-memory holds only user preferences and pointers. Never store diaries or code facts there.
