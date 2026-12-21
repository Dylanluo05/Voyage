# UI revamp working notes (September 2026)

Verbatim working notes from the redesign, moved out of the assistant's memory on 2026-12-21 (it was 35 KB and was
being offered to every session). The durable rules are in `docs/DESIGN.md`; read this only to learn *why* a past
visual choice was made or what was tried and dropped.

## CURRENT DIRECTION (2026-09-21): fixaplan.com — supersedes everything below

User scrapped the wishlabs.ai / purple-glass / layered-illustration hero as "generic
AI slop". New reference is **fixaplan.com** (Framer site, Lenis): black splash with a
**full-bleed video overlay**, white rounded-pill nav ("Fixa." + menu), big white sans
headline with one **italic serif emphasis word** (Switzer + Instrument Serif),
palette black/white/#1a1a1a/#eaeaea, radii 40/24/4px. Wants a full cleaner,
coherent refactor, **step by step with checkpoints** (build mode, but pause for
approval between phases). Final splash video = montage of people travelling / having
fun; clips TBD, so use placeholder footage/poster for now. Live hero at time of
switch: `ParallaxHero.tsx` (6 webps in `public/hero/`, built by
`scripts/build-hero-layers.py`); `HeroScene.tsx` is dead legacy. Taste skills
installed in `.claude/skills/` (design-taste-frontend etc.); Awesome Design plugin
is NOT installed. Note: taste skill bans em-dashes, Instrument Serif-as-default,
purple accent — reference site outranks skill defaults, flag conflicts to user.
Headless Chrome (`--screenshot`) works for screenshots when Playwright MCP is locked;
fixaplan renders black headless (video/scroll reveals), so it can't be fully seen.

### Progress (2026-09-21)
- **Phase 1 DONE** (tokens): neutral palette, single blue accent `#0b76dd`, glass
  tokens flattened to opaque, Switzer-only sans + Instrument Serif italic `.serif-em`,
  ink-black pill buttons (blue on hover), radii 10/16/24/40/pill. User approved.
- **Phase 2 DONE** (splash): `components/SplashHero.tsx` (video playlist crossfade,
  `SPLASH_CLIPS` is the only thing to edit for the real montage; scroll progress `--p`
  via Lenis rAF → frame shrinks to rounded card, text fades). Placeholder Pexels clips in
  `public/video/` (CREDITS.md). Home nav is `position:fixed` via `body[data-route=home]`.
  Dead hero/atmos/grain CSS removed (backup in scratchpad). **Untracked legacy files
  NOT deleted (auto-mode blocked rm; ask user):** `ParallaxHero.tsx`, `HeroScene.tsx`,
  `PageAtmosphere.tsx`, `HeroLabPage.tsx` (+ `/hero-lab` route in App.tsx),
  `public/hero/`, `scripts/build-hero-layers.py`, `src/assets/hero/`.
- **Phase 2 revision (same day):** user found stock clips "lame", wants ACTION montage
  (cliff jumps, skydiving, mountain biking; 1-3s cuts; more colour, lighter tint). Built a
  single pre-cut `public/video/montage.mp4` (11 Pexels cuts, ffmpeg-static installed in
  session scratchpad only, not the project) + `montage-poster.jpg`; SplashHero now a single
  looping video (playlist code removed). Headline = "Do *stupid* stuff with your friends."
  (softened from user's "sh*t" idea; offer the censored version). Added fixaplan-style
  load-in: black curtain + "Life is *short.*" line, curtain lifts, headline rises word by
  word; once per session (`voyage-intro-seen`). Curtain is portalled to body because the
  route-transition wrapper's `transform` breaks `position: fixed`. Legacy hero files deleted
  with user's OK.
- **Phase 2 revision 2 (same day):** user: clip 2 (cliff walk) "lame", serif on emphasis
  word "too elegant", wants "make sh*t happen", "more frantic". Re-cut montage: 17 cuts
  ~1.2s, 1.2x speed, sat 1.22 (bridge leap, snowboard air, pool cannonball, skydive, POV
  MTB, cliff jump...). Headline now "Make *sh*t* / happen." (literal asterisk, user's own
  wording). Emphasis class renamed `.punch` = Switzer 800 italic (Instrument Serif dropped
  entirely; Fontshare loads switzer 400-800 + 701/801 italics). Intro line still "Life is short."
- **Phase 3 DONE (landing below splash), 2026-09-21:** removed all tracked mono eyebrows +
  em-dashes from HomePage/Footer copy; statement = big ink/dim two-tone type with `.punch`
  "both"; features globe kept (palette retuned to blue accent in FeatureGlobe.tsx; WebGL
  unverifiable in headless, only the skeleton halo renders); "Three moves." = asymmetric
  STAIRCASE (indent via `--i`, no cards, no numbering); sidequest card fan enlarged and
  opaque, `--fan-k`/`--hov` vars (old hover rule used a self-referential var = broken);
  closing = dark rounded card "Go do something *worth retelling.*" that bookends the splash;
  CTA labels unified ("Start a trip" / "Open my trips" hero+close, "Browse sidequests").
  Awaiting user checkpoint before phase 4.
- **Phase 4 DONE (2026-09-21, user approved phase 3 incl. staircase/dark close):** repo-wide
  em/en-dash sweep of visible copy (ranges use " - ", placeholders "-"); CSS sweep: 33
  title/button/tab/label rules sentence-cased, 31 micro-labels (badges, stat captions) kept
  uppercase but tracking capped at .06em; footer brand bigger, meta no longer mono; ghost
  parallax words removed from Discover + TripDetail; auth card flat + quiet shadow;
  page-head sub in body font. BUG FIXED: `--glow-*`/`--teal-shadow*` tokens must be
  `0 0 0 0 transparent` not `none` (they sit inside comma box-shadow lists).
  NOT yet verified visually: any logged-in page (needs a test account; ask user before
  creating one in their Atlas DB). Still off-brand: HowToPlayPage (own dark-purple bg +
  purple gradient step circles), `.sq-page-hero` dark gradient, plus the rest of phase 5.
  Dead code still in repo (untracked, ask before deleting): `Parallax.tsx`, `StackSection.tsx`,
  `useParallax.ts`, `useScrollProgress.ts`.
- **Committed + pushed 2026-09-21:** branch `ui-revamp` (commit 4080e20), NOT main. Dead code
  (Parallax/StackSection/useParallax/useScrollProgress) deleted. Untracked and deliberately
  left out of commits: `.agents/`, `.claude/`, `CLAUDE.md`, `skills-lock.json`.
- Third throwaway user (sidequests testing) DELETED, incl. its real claim on a quest.
  `cleanup_test_user.mjs` now also pulls the user's claims/completions/comments from
  `publicsidequests`. Scratchpad `flow.mjs` drives the sidequest flow and fakes Cloudinary +
  the /complete endpoint at the network layer so no proof data is written to the DB.
- **DONE 2026-09-21: trip panel interiors restyled (`.tw-panes` scoped CSS), route-level lazy
  loading (main 254->130 kB gz), montage 8->4 MB, README rewritten, PR #1 opened
  (github.com/Dylanluo05/Voyage/pull/1, `ui-revamp` -> `main`). Eighth throwaway user deleted.**
  **PR #1 MERGED into `main` 2026-09-21 (merge commit 22c8740); local checkout now on `main`.**
  CLAUDE.md merged via PR #2 (branch `add-claude-md`, deleted). `ui-revamp` branch deleted
  (local + remote) once verified fully merged. Deploy audit: NO new env vars, no backend changes;
  new frontend deps only (three, r3f, drei, lenis, phosphor). Untracked, uncommitted:
  `.agents/`, `.claude/`, `skills-lock.json`.
  STILL OPEN (need user): (3) shoot the real montage (then re-cut/compress and update `CUTS`),
  (5) user eyeballs the 3D globe and a real quest completion, merge the PR.
- **ALL PLANNED SCREENS NOW RESTYLED (pushed, `ui-revamp`)**: How to Play, Login/Register
  (`AuthShell.tsx`), LinkedSidequestsPanel, GuestUploadPage done; `DeckFan.tsx` shared.
  Remaining ideas: QA pass (dark/mobile of logged-in trip workspace panes, budget/flights/hotels
  panels still old-style card internals), bundle size (three.js chunk + montage 9MB), open PR to
  main, refresh stale README, real montage swap. Seventh throwaway user deleted.
- **Shared trip page (`/share/:token`) restyled + pushed**: `.sp-*` in SharePage.tsx (hero via
  `TripCover`, stats bar, sticky right-aligned day jumper w/ IntersectionObserver, "Day N" timeline,
  CTA card, print CSS). Sixth throwaway user deleted. Old `.share-*` CSS removed.
  Remaining old-look: How to Play, LinkedSidequestsPanel (trip page), login/register, GuestUploadPage.
- **Trips list + Discover restyled, intro bg now white (pushed to `ui-revamp`)**: `components/trips/
  {TripTile,useTripCover}`, `utils/stockPhoto.ts` (shared cached/throttled Pexels lookup; quest
  covers use it too, old `sq-cover:` localStorage keys orphaned), `mosaicSizes(n)` avoids holes in
  the last row. Signed-out Discover visitors get generated-art covers (photos endpoint needs auth).
  Free plan caps at 3 trips per user, which limits test data. Fifth throwaway user deleted.
  Still old-look: How to Play, LinkedSidequestsPanel, SharePage, login/register.
- **Leaderboard + Profile restyled to match the quest board (pushed, on `ui-revamp`)**:
  `.lbp-*` (giant "Who is winning.", gold/silver/bronze podium adapting to 1-3 players, pinned
  "you" bar, XP-bar rows) and `.pf-*` (hero + dark progress card + 8-step rank ladder + suit
  trophy cards + wishlist chips). `utils/xp.ts` deleted (use `utils/ranks.ts`). Fourth
  throwaway user deleted. Screenshot tip: scratchpad `mock.mjs` mocks `/auth/me`, profile and
  leaderboard responses in the browser, so no DB data or auth rate limit is used.
  GOTCHA hit twice: a `.foo span {}` rule also styles CountUp's inner span; give units their own class.
  Still old-look: How to Play, LinkedSidequestsPanel (trip page), Discover, Trips list, auth pages.
- **Sidequests redesign DONE + pushed (commit b6102cd, zecasal-inspired "Quest Board")**: new files
  `components/quests/{questMeta.ts,useQuestCover.ts,QuestCover,QuestTile,QuestSheet,QuestOverlays,PlayerHud}`,
  `utils/ranks.ts`, `api/photos.ts`; `pages/SidequestsPage.tsx` rewritten; CSS block "QUEST BOARD"
  at end of styles.css (`.qb-* .qt-* .qs-* .qo-* .hud-*`). Covers = viewer proof photo > public
  proof > Pexels stock (via /api/photos/search, cached in localStorage `sq-cover:<id>`) > suit art.
  Old sidequest CSS (`.sq-*`, `.claims-*`, `.claim-*`, `.fw-*`) still in styles.css: prune once
  verified (flip-card* is used by Profile + LinkedSidequestsPanel, keep).
- **Trip workspace redesign DONE (2026-09-21, user asked to organize the trip page, "draw
  inspiration from lookfor.ai")**: `TripWorkspace.tsx` (segmented groups Overview/Plan/Book/
  Money/People + left rail w/ live counts + `TripPane` keep-alive panes, map non-keepalive),
  `TripOverview.tsx` (dark countdown hero, stats strip, day timeline, readiness checklist),
  active section in URL hash, itinerary shows days first w/ collapsible add form,
  `TripNavBar` + its CSS deleted. Committed + pushed to `ui-revamp`. Second throwaway user was
  deleted after. Not yet verified: Book/People panes with real data (flights/hotels/
  collaborators/playlist), Trip log pane, map pane in headless (Google Maps key referer error),
  customize-sections dropdown visually.
- Throwaway test user (created for phase 5 screenshots) was DELETED from Atlas after use.
  Gotcha: `/api/auth` is rate-limited to 20 req / 15 min per IP, and every full page load
  calls `/auth/me`. For logged-in screenshots load once then navigate client-side
  (history.pushState + popstate), see scratchpad `multi.mjs`.
- **Intro v3 (user: previous one "janky"; keep intro colour, keep sidequest card, hero copy
  CENTERED again):** straight wipe via `.splash-intro__bg` translateY (text stays put, transform-only),
  paper plane (Phosphor `paperPlane` in Icon.tsx) flying a bezier across the sky panel with a
  contrail revealed by clip-path in step with it (keyframes generated in python from the same
  path samples; icon nose points NE so rotate = heading + 45deg). Video playback deferred
  until reveal; video zoom removed. Third commit on `ui-revamp`.
  LESSON: never `str.replace(old, new)` with a slice-derived `old` without asserting it is
  non-empty; an empty `old` inserts `new` between every character (corrupted styles.css once,
  recovered exactly by `replace(new, '')` and diffed against HEAD).
- **Phase 5 DONE + second commit pushed to `ui-revamp` (2026-09-21).** Opening screen made
  Voyage-specific (user: "too similar to fixaplan"): sky-tint intro `#eef5fd→#d9e9fb`,
  drawing route-arc SVG + blue full stop, curved horizon wipe (`clip-path: ellipse`),
  left-aligned hero, sidequest playing-card caption synced to montage cuts (`CUTS` in
  SplashHero.tsx, XP = backend computeXp), nav compass mark + ink Sign up. Intro plays on
  every load/reload (module-level `introPlayed`, not sessionStorage).
- **Next: Phase 5 (app screens). Earlier note, phase 4 scope (shared components: footer/buttons/cards/forms/page heads) then 5 (app screens),
  plus a repo-wide em-dash + uppercase-tracked-label sweep. Original plan:** Phase 3 landing sections below splash (trim eyebrows, kill em-dashes in copy,
  rework statement/globe/how/sidequests/footer), then 4 shared components, 5 app screens.
- Tooling: `node shot.mjs` CDP script (in session scratchpad) screenshots at scroll
  fractions when Playwright MCP is locked.

## Older notes (wishlabs-era, now superseded)

Revamping Voyage `frontend/` to stop looking AI-generated. User references:
wishlabs.ai, taxo.ai. Light theme primary; dark toggle must keep working.
Phased — landing page + shared chrome + design tokens now, app screens later.

## Direction (v2, from 2026-09-09)

v1 (editorial Fraunces serif / warm bone / terracotta) was rejected as "not
modern." **v2 = modern light frosted glass:**

- **Fonts:** Clash Display (wide bold display + wordmark) + Switzer (body) from
  **Fontshare** (`index.html` link), JetBrains Mono (Google). Headings weight
  600–700, `word-spacing: 0.06em` (Clash runs tight).
- **Palette:** cool near-white `--canvas #F5F6FA`, ink `#16182A`, **electric
  indigo `--accent #6366F1`** (remapped over legacy `--teal`/`--primary`).
- **Glass:** `--glass-*` tokens + `.glass` utility (frosted bg, hairline border,
  soft shadow; `@supports`/`prefers-reduced-transparency` → solid fallback).
  Applied to nav pill, `.card`, `.how-step`, `.sq-card`, hero secondary button
  (`.btn--glass`). Faint indigo/violet/cyan radial blobs on `.landing` bg give
  the glass something to refract.
- Hero = the one vivid painted moment, then fades to the light glass body.

**Hero "immersion" pass (2026-09-09):** to match wishlabs' feel — headline is now
BIG, centered ~29% down, WHITE, sitting *in* the scene (peaks flank it); **no dark
scrim** — a soft radial light bloom (`.hero::after`, z-3) behind the headline
carries contrast; sky gradient is high-key periwinkle→lavender→rose→violet (no
navy/dark). Content slimmed to kicker + h1 + one-line sub + 2 buttons (stats/long
sub removed; the `.hero-corner` tagline holds the stat facts). `.hero-stats` CSS
is now dead. **Remaining gap vs wishlabs is the ART** — theirs has a central
built subject + symmetric pyramid composition; ours is generic peaks. Next: a
single-scene Firefly prompt with a focal structure, symmetry, and clear upper-sky
space for the title.

Legacy var names all preserved in `:root` + `[data-theme="dark"]` so untouched
app screens keep rendering (they look "transitional" until Phase 2).

## Hero art — `components/HeroScene.tsx` (LAYERS mode, 2026-09-10)

Rebuilt to the **wishlabs.ai** hero model (decoded their Framer DOM: 6 stacked
transparent PNGs — mountain/valley/factory/cloud/gradients — each `object-fit:
cover` full-bleed portrait, per-layer `translateY` + `scale` on scroll).

Auto-selects a mode from `src/assets/hero/` (`import.meta.glob`):
- **LAYERS (current, LIVE)** — numbered `01-…06-` files, back→front, each →
  `hero-l hero-art hero-art--N` (N by sort index). No more `layerStyle()` JS —
  **every layer's parallax is explicit CSS** in `styles.css` `.hero-art--N`:
  translateY `calc(var(--sy) * -Npx)`, `scale(calc(1 + var(--sy)*k))`,
  `translateX(calc(var(--mx)*Npx))` pointer sway, z-index. Canonical layers:
  `01-sky.jpg` (opaque base, z1) · `02-range.png` (z2) · `03-cloudsea.png`
  (z3, `mix-blend:screen`, drift anim) · `04-statue.png` (z5, behind headline) ·
  `05-cloudfront.png` (z8, screen, IN FRONT of headline) · `06-foreground.png`
  (z9, frontmost). `.hero-inner` is z6. Layers 5 & 6 ride `--syq` (= sy², set in
  `useHeroParallax`) not `--sy`, so they hang back early and only sweep the
  headline late; also `height:116%` so the rise never bares a bottom edge.
  `.hero` now `108vh` for parallax runway. Mobile (`≤940px`) overrides dial the
  travel back + `object-position:50% 44%`.
- **SCENE** — single `00-scene.jpg` (kept as fallback; the Rio painting the
  stand-ins were sliced from). `.hero-slice--far/near` 2-slice code still there.
- **PROCEDURAL** — CSS/SVG fallback if the folder's empty.

**`useHeroParallax` (HomePage)** now also sets `--mx`/`--my` (pointer, -1..1) and
`--syq` (sy²). Still a plain native `scroll` listener — do NOT wrap in `useLenis`
(breaks `--sy`, see gotcha below).

**Real art is now live (2026-09-11).** Firefly can't render "Christ"/"Redeemer"
by name (content filter) — worked around by describing it purely by shape
("colossal white stone Art Deco statue, robed figure, arms spread") with no
religious naming. Firefly also has **no transparent-background output for
text-to-image** (that toggle is Video-only / batch-upload-only) — so all 6
layers were generated **opaque on a flat background** (pale-grey for
02/04/06, charcoal for 03/05, chosen per-layer for max contrast) and Claude
keyed them in Python: flood-fill from the border (not a flat threshold) so
bg-colored pixels *enclosed by* the subject (e.g. a pale robe highlight)
survive instead of getting punched into holes — this was the fix that made
`04-statue` key perfectly with zero interior holes despite marble getting
nearly bg-colored in spots. De-spilled (`fg = bg + (px-bg)/alpha`) so no grey/
charcoal fringing. Re-encoded as WebP (PNG→WebP cut `04`/`06` from 2.3MB/
3.4MB to 228KB/379KB; total hero art ≈1MB). Script + method live only in
scratchpad this session — not committed; redo-from-scratch if a layer needs
re-keying (ask user to resend the flat opaque export).

**Two bugs found only once real (non-stand-in) art exposed them:**
1. **CSS specificity trap**: `.hero-art--N img { object-position }` and
   `.hero-art--5,--6 { height:116% }` (1-class selectors) were silently
   losing to the earlier blanket `.hero-scene--layers .hero-art img { … }` /
   `.hero-art { height:100% }` rules (2-class, same-or-higher specificity) —
   **every override was a no-op**. Fixed by prefixing overrides with
   `.hero-scene--layers` to match/beat the blanket's specificity. Lesson:
   a per-`--N` override next to a blanket rule on the same shared class
   needs its selector specificity checked, not just "it's below it in the
   file."
2. **06-foreground swallowed the whole hero at rest** — the real art is a
   dense canopy filling ~80% of its own frame (almost no built-in headroom),
   unlike the stand-in slices. `object-position` alone can't manufacture
   headroom that isn't in the source. Fixed with an explicit CSS
   `mask-image: linear-gradient(180deg, transparent 30%, #000 58%)` on
   `.hero-art--6` — forces it to only read in the hero's lower half
   regardless of the art's own alpha (same trick `.hero-slice--near` used in
   SCENE mode). **If a future regenerated layer is similarly "too dense,"
   reach for a mask before fighting it with object-position/scale.**

Per-layer `object-position` (derived from each layer's actual alpha profile,
not guessed): `02` 50%/65%, `03` 50%/30%, `04` 50%/10% (keeps head+arms;
pedestal/knoll intentionally hides behind 06's canopy — reads as the statue
rising out of the jungle), `05` 50%/58%, `06` 50%/62%. `00-scene.jpg` deleted;
SCENE mode is dead code until something's dropped in `00-*` again.

### Hero art, take 4 (2026-09-11): abandoned AI-generated art entirely → hand-built SVG

After the raster pipeline (below) kept producing incoherent/wrong-scale
results across three separate attempts (single painting → 6 independent
Firefly layers → multi-landmark master painting, each hitting new problems:
content-filter blocks on "Christ", no transparent-bg output, statue always
generated too large relative to the vista, landmarks duplicating/blending
when several were requested in one prompt), **user asked to just build it in
code instead, same philosophy as [[FeatureGlobe]]** — no more Firefly re-rolls.

**Current state (LIVE): `HeroScene.tsx` `ProceduralScene`, mode = PROCEDURAL.**
`frontend/src/assets/hero/` is now **empty on purpose** — LAYERS/SCENE modes
are dead code kept only in case a future art pass wants generated art again.
Built: the existing procedural ridge/cloud CSS (was previously a plain
fallback, now the actual design) + **five hand-drawn SVG landmark
silhouettes** (`ChristIcon`, `EiffelIcon`, `LibertyIcon`, `OperaIcon`,
`GreatWallIcon`) planted directly on `RIDGE_MID`/`RIDGE_NEAR`'s own peak
coordinates, inside the *same* `<svg>` as their ridge (not a separate overlay)
so they inherit the exact same parallax transform with zero extra positioning
math. Each icon reuses `TONE_FILL`/`TONE_RIM` — literally the ridge's own fill
color plus one shared warm rim-light tone — which is *why* it meshes: same
tokens as the rest of the scene, not a separately-generated/lit asset.

Placement: Eiffel Tower + Christ (tallest/central) + Great Wall (spanning two
peaks with crenellation + a watchtower) on `RIDGE_MID`; Statue of Liberty +
Sydney Opera House (5 overlapping shell arcs) on `RIDGE_NEAR`. All ~40-60
SVG-units tall against ~400-unit peaks — small/distant, matching the "small
building on the peak" scale wishlabs actually uses (this had been the whole
scale problem with the AI art: it kept generating the statue to fill nearly
the entire frame).

**Bugs hit and fixed while building this:**
1. Opera House's 5 overlapping same-color shell arcs merged into one jagged
   blob at icon scale — fixed by giving every shell (not just one) its own
   rim-light stroke, and switching from a quadratic-bezier "tent" curve to a
   true elliptical arc (`A rx,ry 0 0 1 …`) for a rounder "sail" silhouette.
2. Liberty's crown read as two ambiguous stubs — widened to an explicit
   5-point zigzag path.
3. **`preserveAspectRatio="none"` on the ridge SVGs (fine when they were pure
   abstract silhouettes) badly distorts hand-drawn icons** — a viewBox
   (1440×500) that gets non-uniformly stretched to whatever odd aspect the
   container has turns circular heads into ellipses. Switched ridge-mid/near
   to `xMidYMax meet` (preserve aspect, letterbox rather than distort) so the
   icons stay true. Tradeoff: on mobile (narrow+tall viewport → the ridge's
   very wide 1440:500 viewBox becomes width-bound under `meet`) the mountains
   render noticeably flatter/shorter, since letterboxing eats vertical space
   that used to come from non-uniform stretch. Mitigated (not fully solved)
   by excluous ridge-mid/near from the mobile `.hero-l{width:100%}` reset and
   giving them `width:145%` instead — boosts effective scale some. **If
   mobile mountain prominence matters more later**: the real fix is a
   separate, taller-aspect viewBox/path authored specifically for narrow
   viewports (JS-conditional or a second hidden-by-default SVG), not
   attempted here — diminishing returns for the time this session had left.

**Net result**: hero art is now 100% code, zero image bytes shipped (build
output has no hero raster assets at all), zero dependency on any generator's
content policy or run-to-run consistency, and trivially tunable (edit a
coordinate/color constant, not regenerate an image). `frontend/src/assets/
hero/README.md` rewritten to point here instead of carrying a generation
brief.

---

### Superseded: the raster-art pipeline (2026-09-10 → 2026-09-11 morning)

Kept below for the record of what was tried and why each attempt failed —
not current behavior. Skip unless resurrecting AI-generated hero art.

**Follow-up fix (same day): layers looked "see-through" — user wanted
wishlabs-solid.** Two causes, both fixed:
1. `mix-blend-mode: screen` on `.hero-art--3`/`--5` (the cloud layers) —
   `screen` never occludes, it only lightens, so even a fully-opaque cloud
   pixel let the mountain/statue behind it show through instead of covering
   it. **Removed `screen` from both** — plain alpha compositing now, so a
   solid pixel is solid.
2. Once occlusion was real, `06-foreground`'s slow 28%-tall mask gradient
   (`transparent 30%→#000 58%`) read as a long translucent haze rather than a
   crisp treeline — tightened to an 10%-tall ramp (`transparent 42%→#000 52%`).
3. **New bug exposed by fix #1**: `.hero-art--5` sat in front of the headline
   (z8) for the "clouds cross the text" flourish — fine under `screen` (just
   glowed), but with real occlusion it blotted out whole letters at rest.
   Moved it to **z4** (behind the statue z5, behind `.hero-inner` z6) — it's
   now a mid atmosphere layer flanking the statue instead of a text-crosser;
   layer 6 (foreground, z9) alone does the "sweeps over the headline on
   scroll" job, which is the more obvious/dominant version of that effect
   anyway. **Lesson for next time an art/blend-mode combo is chosen: `screen`
   only ever looks right on genuinely bright, sparse content over a dark
   layer beneath it (like the old CSS-drawn `.hero-clouds-*` wisps it was
   copied from) — a big, keyed, painterly PNG cloud is not that, and reads as
   a bug ("ghostly") rather than a glow.** Re-verified rest + mid-scroll.

## Other

- New files (v1, still used): `components/Footer.tsx`, `components/Icon.tsx`
  (Phosphor light weight), `hooks/useReveal.ts`, `components/HeroScene.tsx`.
- Verify: `cd frontend && npm run typecheck && npm run build`. No test suite.

## Landing "What it does" — interactive feature globe (2026-09-09)

Replaced the generic picsum zig-zag (`.feat-row`/`.feat-visual`, now deleted from
CSS) with a WebGL globe + clickable feature list. User picked: reuse three.js /
"click feature → globe spins to it".

- **`components/FeatureGlobe.tsx`** — r3f `<Canvas>` (NO drei; custom pointer-drag
  on `gl.domElement`). Indigo sphere + graticule + 5 great-circle arcs looping the
  feature cities + glowing pins. `Rig` eases `group.rotation` toward a target;
  auto-drifts when idle (>~6s since interaction), drag to spin, and on `activeId`
  change computes `targetY = -atan2(local.x, local.z)` (local = city vec ·
  tiltEuler) to bring that city to the front. Palette swaps on `data-theme` via
  MutationObserver. `frameloop="demand"` + instant spins under reduced-motion.
- **`components/FeatureGlobeMount.tsx`** — `React.lazy` + `Suspense` + an
  IntersectionObserver (400px rootMargin) so `three` loads only near-view, + an
  error boundary → `.fg-globe-skel` disc fallback (no WebGL / chunk fail).
- **HomePage**: `FEATURES` gained `id`/`city`/`lat`/`lng`; `activeFeat` state,
  `selectFeat` (kills auto-advance), 5.2s auto-advance interval (off under
  reduced-motion / tab hidden). Section = `.feat-globe` → `.fg-stage` grid
  (`.fg-list` accordion buttons | `.fg-globe-col`). Globe is `order:-1` on mobile
  (<900px).
- **Bundle**: `FeatureGlobe` is its own ~222KB-gz lazy chunk; main bundle
  unchanged. `three` + `@react-three/fiber` only. **`@react-three/drei` must stay
  in package.json even though nothing imports it** — removing it breaks r3f's JSX
  intrinsic types at typecheck (drags in the `@types/three` fiber v8 needs). It
  does not bundle. Deleted the old `components/Globe.tsx` (terracotta, used drei).
- CSS: `.fg-*` block replaced `.feat-row`/`.feat-visual`. `.fg-item-btn` needs
  explicit `border-radius:0; box-shadow:none` to beat the global `button` style.

## Phase 2 (IN PROGRESS, started 2026-09-09) — app-wide glass + creative scroll

Plan file: `~/.claude/plans/bright-mixing-sunset.md`. User chose: go all-in
everywhere / animated gradient mesh (light) / add Lenis / one big pass.

**Done:**
- Dep: `lenis@1.3.26`. `components/SmoothScroll.tsx` (ReactLenis `root`,
  bypassed under reduced-motion), mounted in `App.tsx` wrapping everything.
- `components/PageAtmosphere.tsx` — fixed `.atmos` gradient-mesh (5 `.atmos-blob`
  drifting on `atmos-drift` keyframes, `--atmos-play` paused on `visibilitychange`),
  mounted once. CSS: `body,#root{background:transparent}` + `html{bg:--canvas}` so
  it shows through. `body[data-route=…]` (set by `App.tsx` `routeFamily()`) nudges
  blob hue per section.
- `App.tsx` restructured: `<SmoothScroll><Shell/></SmoothScroll>`, `Shell` has
  `PageAtmosphere` + `RouteTransition` (keys `<Routes>` on pathname → `.page-enter`
  fade/rise/blur, scrolls to top via `lenis.scrollTo`).
- Hooks: `useParallax.ts`, `useCountUp.ts`, `useScrollProgress.ts` (last two/three
  partly UNUSED infra — `useParallax`/`useScrollProgress`/`Parallax.tsx` have no
  call sites yet). `useReveal.ts` extended: `data-reveal="up|fade|scale|blur|mask"`,
  `data-reveal-stagger` (children cascade via `--i`), `-delay`, `-repeat`; keeps the
  `.is-in`/`.revealed` contract.
- Components: `Reveal.tsx` (self-contained IO wrapper, `as`/`variant`/`stagger`/
  `style`), `CountUp.tsx` (tweens on first view), `Parallax.tsx`, `StackSection.tsx`
  (sticky pin, flow-fallback <720px).
- `styles.css`: glass tokens `--glass-blur-heavy`/`--glass-sheen`/`--glass-edge`;
  `.glass::before` sheen; `.glass--heavy/--thin/--raised`; `.glass-card/-panel/
  -field/-modal/-backdrop/-tabs/-bar`; `.page-head` (sticky glass header);
  `.page-enter`; reveal-variant CSS; StackSection CSS. **Systematic glass pass**
  appended at EOF: grouped selector list (`.trip-card-v2`, `.sidequest-card`,
  `.sub-card`, `.lb-row`, `.playlist-panel`, all `-panel` widgets, `.nav-dropdown-menu`,
  `.trip-navbar`, …) → `--glass-bg-strong` + blur `!important` w/ `@supports` +
  reduced-transparency fallbacks. `.auth-page` → `.glass--heavy` look.
- `Icon.tsx` curated set expanded ~20 → ~55 (calendar, clock, list, check, trophy,
  crown, medal, plus, close, camera, etc). Phosphor names verified in
  `node_modules/@phosphor-icons/react/dist/csr/`.
- Pages updated (page-head + Reveal + glass + count-up + emoji→Icon): Discover,
  Trips, Leaderboard (podium bars grow on reveal), Profile, HowToPlay (sections
  wrapped), Subscription, Sidequests (glass-tabs, count-up stats).
- `TripDetailPage`: `useLenis().stop()/start()` on `DndContext`
  `onDragStart`/`onDragEnd`/`onDragCancel` so Lenis & @dnd-kit autoscroll don't
  fight. (Itinerary is vertical day sections — no horizontal scroller.)
- Verified: typecheck + build clean; Discover/Login/HowToPlay screenshotted
  light+dark, 390px no overflow. Playwright runs the reduced-motion path but
  atmosphere/glass render identically.

**Gotcha:** wrapping `useHeroParallax` (HomePage) with `useLenis()` BROKE `--sy`
updates — reverted to the plain native `scroll` listener (Lenis emits real scroll
events in root mode, so native listeners work fine). Don't re-add `useLenis` there.

### Phase 2 finish pass (2026-09-10)

- **Emoji→Icon sweep** finished: WeatherWidget (weather glyphs → CloudSun/CloudRain/
  etc), CommuteWidget (car/walk/bus/bike), BudgetPanel, Flights/HotelsPanel meta
  rows, ItineraryItemCard, Lightbox, TripChatPanel, LinkedSidequestsPanel,
  TripLogPanel (star rating → `<Icon star weight=fill/regular>`), PlaylistPanel,
  DayAnchorEditor, Share/GuestUpload, TripDetailPage, SidequestsPage (⚡/📍/📅/⚑/
  📎/💬 → lightning/pin/calendar/flag/link/comment). `Icon.tsx` set now ~75.
  **Kept as real emoji:** card-suit pips ♠♥♦♣, ItineraryItemCard reaction row
  👍👎❤️🔥😂. Main bundle +~16KB gz from the added icon modules — acceptable.
- **Panel Reveal wrappers**: Budget/Hotels/Flights/Expense/Collaborators/
  LinkedSidequests/Playlist/TripLog/Weather panels now `<Reveal as="section"…>`.
  `Reveal.tsx` gained an `id` passthrough (panels use `id="budget-section"` etc as
  TripNavBar scroll anchors — must survive).
- **`.htp-card`**: pulled out of the grouped glass `!important` selector → back to
  its original solid white-on-dark-orb design (the glass override was making it
  look flat-grey in light theme).
- **Signature scroll moments** (partial): TripDetailPage got a `.trip-hero`
  parallax band — a huge faint destination word (`<Parallax speed={-0.16}>`)
  drifting behind the title. DiscoverPage got a `.discover-ghost` parallax word +
  a `<CountUp>` trip count in the subhead. The pinned-`StackSection` moments
  (HowToPlay deal-the-cards, Sidequests scoring pin) are still NOT built —
  `StackSection` component is ready but unused.
- **Verified live** with backend running (Mongo Atlas): registered a throwaway
  user, made a trip, added 4 items via API, **drag-reordered them — works, Lenis
  stop/start during drag confirmed, order persisted**. Walked Trips / TripDetail /
  Sidequests / Discover in light + dark, 390px. Test user + trip deleted after.
  (Google Maps throws `RefererNotAllowedMapError` on localhost:5174 — pre-existing
  env issue, not our code.)

### Glass polish fixes (2026-09-10, after user feedback)

- **`--glass-edge` token was too harsh** (bright 1px top line + a dark
  `inset 0 -20px 40px -28px` bottom vignette made every panel look embossed /
  "jagged"). Cut to just `inset 0 1px 0 rgba(255,255,255,0.5)` (light) / `0.1`
  (dark). `--glass-sheen` also dialed down.
- **Nav dropdowns must NOT be frosted** — `.nav-dropdown-menu` +
  `.trip-nav-customize-dropdown` pulled out of the grouped glass `!important`
  selector and given an explicit **opaque `var(--surface)`** rule (frosted-on-
  frosted against the nav pill was unreadable / merged).
- **`.trip-navbar`** was a hard-edged full-width block → now a rounded floating
  bar: `border-radius: var(--r-lg)`, full `border`, `box-shadow`, `margin-top`,
  `top: 74px`, NO `overflow:hidden` (would clip the sections dropdown).
- **Hero CTAs looked "blurred"** — `.btn--glass` has `backdrop-filter: blur(18px)`
  which over the vivid hero art reads as a smudge. Added `.hero .btn--glass`
  (solid `#fff`, no backdrop) + `.hero .btn--primary` (`--accent-strong` solid,
  bigger shadow). Dark: `.hero .btn--glass` → `#1b1d2e`.
- **CircularProgress** (budget rings) looked like broken arcs — the track circle
  was `stroke="rgba(255,255,255,0.12)"`, invisible on light bg. Now a
  `.circ-progress-track` class → `var(--hairline-strong)` / theme-aware, + the
  progress arc got a `drop-shadow` glow + dashoffset transition. BudgetPanel
  legacy teal/ochre colors (`#2C7A7B` etc) → indigo/violet/cyan; `CATEGORY_COLORS`
  and the progress-bar gradient modernized.

**Still not done:** the two pinned `StackSection` scroll sequences; `useParallax`
hook still has no call sites (Parallax component does now). Hero image re-drop
(unrelated, user's task).
