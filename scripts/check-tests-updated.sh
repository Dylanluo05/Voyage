#!/usr/bin/env bash
# Fails when a change touches application code but no test file, so tests move with the features.
#
#   scripts/check-tests-updated.sh [base-ref]        (default base: origin/main)
#
# Application code = backend controllers/routes/lib/models/middleware/config/app, and frontend
# pages/components/hooks/context/api/utils. A "test" = any *.test.ts(x|mjs), anything in e2e/tests,
# or the shared harness in backend/src/test.
#
# Escape hatch for changes that genuinely need no test (copy edits, pure refactors already covered):
# put [skip-test-check] in the PR title or any commit message, or set SKIP_TEST_CHECK=1.
set -euo pipefail

BASE="${1:-origin/main}"
APP_RE='^(backend/src/(controllers|routes|lib|models|middleware|config)/.+\.ts|backend/src/app\.ts|frontend/src/(pages|components|hooks|context|api|utils)/.+\.(ts|tsx))$'
TEST_RE='(\.test\.(ts|tsx|mjs)$|^e2e/tests/.+\.ts$|^backend/src/test/)'

if [[ "${SKIP_TEST_CHECK:-}" == "1" ]]; then echo "Test check skipped (SKIP_TEST_CHECK=1)."; exit 0; fi

if ! git rev-parse --verify --quiet "$BASE" >/dev/null; then
  echo "Base ref '$BASE' not found; cannot compare. (Fetch it, or pass another base.)" >&2
  exit 2
fi

messages="$(git log --format=%B "$BASE"..HEAD)${PR_TITLE:-}"
if grep -qF "[skip-test-check]" <<<"$messages"; then echo "Test check skipped ([skip-test-check])."; exit 0; fi

changed="$(git diff --name-only "$BASE"...HEAD)"
app_changed="$(grep -E "$APP_RE" <<<"$changed" | grep -vE "$TEST_RE" || true)"
tests_changed="$(grep -E "$TEST_RE" <<<"$changed" || true)"

if [[ -z "$app_changed" ]]; then echo "No application code changed; nothing to check."; exit 0; fi
if [[ -n "$tests_changed" ]]; then
  echo "Application code and tests both changed. Tests touched:"; sed 's/^/  /' <<<"$tests_changed"; exit 0
fi

{
  echo "::error title=Tests not updated::Application code changed but no test did."
  echo
  echo "Changed application files:"; sed 's/^/  /' <<<"$app_changed"
  echo
  echo "Add or update tests for the behaviour you changed (see TESTING.md > Keeping tests in sync),"
  echo "or put [skip-test-check] in the PR title if this change genuinely needs none."
} >&2
exit 1
