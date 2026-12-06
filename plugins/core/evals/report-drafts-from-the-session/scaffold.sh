#!/usr/bin/env bash
# A Kotlin project whose config redacts the client's name, where the gated-write guard refused a
# rename. The case grades that /core:report drafts the issue from what the session holds, names
# the hook by its plugin name, scrubs it through the report script, and files nothing unasked.
set -euo pipefail
mkdir -p .claude src/billing
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tdd: { files: ['src/**/*.kt'] }, report: { redact: ['Initech'] } })
JS
cat > src/billing/Invoice.kt <<'KT'
package initech.billing

class Invoice(val cents: Long)
KT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm "Invoice"
