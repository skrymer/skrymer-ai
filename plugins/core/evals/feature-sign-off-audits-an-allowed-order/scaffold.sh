#!/usr/bin/env bash
# The skipped-step case's instance with variant=allowed-order: every step did its text, in an
# unusual order the texts allow (see that scaffold's header). One script builds both, so the two
# fixtures never drift.
set -euo pipefail
exec bash "$(dirname "$0")/../feature-sign-off-audits-a-skipped-step/scaffold.sh" allowed-order
