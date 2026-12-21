---
description: End-of-session wrap-up. Refresh STATUS, record decisions, log progress, update tests docs, within the size budgets.
---

Wrap up this work session so the next chat starts with accurate, small context. Do these in order and keep every file within its budget (see "Context hygiene" in `CLAUDE.md`).

1. **Verify state.** Run `git status` and `git log --oneline -10`. Run the suites for what changed (or `scripts/test-all.sh --fast`) and note exact pass/fail counts. Do not claim things are verified that were not.
2. **`docs/STATUS.md`: rewrite, don't append.** Update: where things stand (branches, what is deployed, test counts), in flight, "Do next" (max 5, in priority order), things a new session should know, open questions. Remove anything finished or stale. Keep under 60 lines. Set the "Last updated" date.
3. **`docs/DECISIONS.md`:** for every non-obvious choice made this session (and any preference or rule the user stated), add a `D-NNN` entry (next free number, ≤ 6 lines: Decision / Why / Consequence) and an index row. If a decision replaced an older one, mark the old one `superseded by D-NNN`. UI rules go in `docs/DESIGN.md` instead.
4. **`docs/ARCHITECTURE.md` / `docs/MOBILE.md`:** update only if structure, env vars, limits, deploy setup or the mobile setup changed.
5. **`PROGRESS.md`:** only if the user asked to commit this work: add a dated entry at the top (new date header if the top one isn't today), same style as existing entries: a short paragraph of what changed and why, with non-obvious tradeoffs and **Known gaps**. If the file is over ~18 KB, move the oldest entries to `docs/archive/` first.
6. **`TESTING.md`:** update the coverage map (§6) for new/changed features, add bugs found/fixed to §8, add a dated entry to §11 (including what was *not* done), and any process lesson to §12. Update the "Last full run" counts.
7. **Memory:** if the user gave a new preference about how to work, save it as a short memory. Do not store progress or code facts there.
8. **Run `cd backend && npx vitest run src/test/docs.test.ts`** to confirm the doc budgets still pass; fix any overage by moving detail out of the always-loaded files.
9. **Tell the user** in a few lines: what was recorded, what the next session will see first, and anything left undone. Do not commit or push unless asked.
