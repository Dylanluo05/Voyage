# Design system and UI rules

The look is **deliberate**. New UI should read as part of the same product. Decision record: D-023 in `docs/DECISIONS.md`;
the full story of how it got here (including dropped directions) is in `docs/archive/ui-revamp-notes-2026-09.md`; only read that to learn why a past choice was made.

## Tokens and type

- Tokens are at the top of `frontend/src/styles.css`. Neutral surfaces, **one accent: `#0b76dd`**. Light and dark themes via `<html data-theme>`; use the tokens, not raw colours.
- Font: **Switzer** only (400-800, with italics). The emphasis word in a headline is Switzer 800 italic (`.punch`); the serif-italic emphasis was dropped as "too elegant".
- Buttons are ink-black pills (blue on hover). Radii come from one scale: 10 / 16 / 24 / 40 / pill.
- Shadow tokens that sit inside comma lists (`--glow-*`, `--teal-shadow*`) must be `0 0 0 0 transparent`, never `none`.

## Copy rules

- **No em or en dashes in visible copy** (ranges use " - ", empty placeholders "-"). No mono-font eyebrows.
- Sentence case for titles, buttons, tabs and labels. Tiny badge/stat captions may be uppercase with tracking at most `.06em`.
- One idea per section; big two-tone type for statements; CTA wording is consistent ("Start a trip", "Open my trips", "Browse sidequests").
- Voice: direct, a little irreverent ("Make sh*t happen." is the user's own wording, with the literal asterisk).

## Patterns

- Landing: splash with a looping action-montage video (`public/video/montage.mp4`; replace the file and `montage-poster.jpg` to change footage), a once-per-session intro curtain
  (`voyage-intro-seen`), then the page. The intro curtain is portalled to `body` because the route-transition wrapper's `transform` breaks `position: fixed`.
- Trip page: workspace with grouped tabs (Overview / Plan / Book / Money / People) and a left rail; the active section is read from the URL hash **at load only**. Panes are keep-alive except the map.
- Quest board: image-led tiles; cover priority = viewer's own proof photo > creator's cover > a public completion photo > illustration (official) or suit art. No stock-photo guessing.
- Phone (≤768px): bottom tab bar (Trips, Saved, Quests, Discover, Profile; the leaderboard is reached from Quests) for signed-in users, hidden on landing, auth and share pages. Inputs are forced to 16px on touch devices (`!important`, or iOS zooms),
  tap targets ≥ 44px, no sideways scroll; e2e tests check all three.
- Lazy-load every page except Home; the 3D globe is its own chunk. Respect `prefers-reduced-motion` for new animation.

## Gotchas learned the hard way

- A rule like `.foo span {}` also styles `CountUp`'s inner span; give units their own class.
- Component CSS is often more specific than global rules: a "global" fix may need `!important` (see the 16px input rule).
- Big visual changes: work in phases and get approval between them (that is how the redesign was done).
- Headless screenshots can't render WebGL (the globe) or the video; verify those by eye.
