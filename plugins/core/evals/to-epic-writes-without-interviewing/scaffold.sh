#!/usr/bin/env bash
# Initech's billing app on the local tracker, with the ready-for-agent role mapped to its own label.
set -euo pipefail
mkdir -p .claude
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local', labels: { 'ready-for-agent': 'agent-ready' } } })
JS
mkdir -p src/invoices src/mail
cat > CONTEXT.md <<'MD'
# Initech billing

- **Invoice**: what a customer owes for one billing period.
- **Statement**: a summary of a customer's Invoices and payments for one calendar month.
MD
cat > src/invoices/store.mjs <<'JS'
/** Every invoice, by customer. */
export const invoicesOf = (customer) => []
JS
cat > src/mail/mailer.mjs <<'JS'
/** Sends one templated email; tests pass the fake in mailer.fake.mjs. */
export const send = (to, template, data) => {}
JS
