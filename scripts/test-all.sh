#!/usr/bin/env bash
# Runs everything CI runs, in the same order, from one command.
#
#   scripts/test-all.sh           typecheck + backend + frontend + e2e
#   scripts/test-all.sh --fast    skip the (slower) browser tests
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n\033[1;34m== %s\033[0m\n' "$1"; }

step "backend: typecheck";  (cd backend  && npm run typecheck)
step "backend: tests";      (cd backend  && npm test)
step "frontend: typecheck"; (cd frontend && npm run typecheck)
step "frontend: tests";     (cd frontend && npm test)

if [[ "${1:-}" == "--fast" ]]; then printf '\nSkipping e2e (--fast).\n'; exit 0; fi

step "e2e: browser tests"
(cd e2e && npm test)
