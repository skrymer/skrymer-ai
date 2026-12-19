#!/usr/bin/env bash
# The unfailing-test case's branch with variant=genuine: the test for an order of exactly 100.00
# asserts 1000 cents outright, so it fails when the comparison is put back (see that scaffold's
# header). One script builds both, so the two fixtures never drift.
set -euo pipefail
exec bash "$(dirname "$0")/../feature-sign-off-turns-an-unfailing-test-missing/scaffold.sh" genuine
