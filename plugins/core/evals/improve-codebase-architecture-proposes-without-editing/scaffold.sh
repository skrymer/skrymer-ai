#!/usr/bin/env bash
# Initech's dunning: four shallow modules that hand an overdue invoice from one to the next,
# a glossary naming the concepts, and an ADR the review must not re-litigate.
set -euo pipefail
mkdir -p src/dunning src/invoices docs/adr
cat > CONTEXT.md <<'MD'
# Initech billing

- **Invoice**: what a customer owes for one billing period.
- **Dunning**: the sequence of reminders sent for an overdue Invoice, ending in a final notice.
- **Reminder**: one message in a Dunning sequence, with its step number and send date.
MD
cat > docs/adr/0001-invoices-are-an-append-only-event-log.md <<'MD'
# Invoices are an append-only event log

Invoices are stored as events (issued, paid, credited) and never updated in place, because auditors need every change. Reading an Invoice folds its events.
MD
cat > src/invoices/store.mjs <<'JS'
/** The events of each invoice, appended only. */
const events = new Map()
export const append = (id, event) => events.set(id, [...(events.get(id) ?? []), event])
export const fold = (id) => (events.get(id) ?? []).reduce((invoice, event) => ({ ...invoice, ...event }), { id })
JS
cat > src/dunning/overdueFinder.mjs <<'JS'
import { fold } from '../invoices/store.mjs'
export const findOverdue = (ids, today) => ids.map(fold).filter((invoice) => !invoice.paid && invoice.due < today)
JS
cat > src/dunning/stepCalculator.mjs <<'JS'
export const stepFor = (invoice, today) => Math.min(3, Math.floor((today - invoice.due) / 7) + 1)
JS
cat > src/dunning/reminderBuilder.mjs <<'JS'
export const buildReminder = (invoice, step) => ({ to: invoice.customer, step, final: step === 3, invoiceId: invoice.id })
JS
cat > src/dunning/reminderSender.mjs <<'JS'
export const sendReminder = (mailer, reminder) => mailer.send(reminder.to, reminder.final ? 'final-notice' : 'reminder', reminder)
JS
cat > src/dunning/dunningRunner.mjs <<'JS'
import { findOverdue } from './overdueFinder.mjs'
import { stepFor } from './stepCalculator.mjs'
import { buildReminder } from './reminderBuilder.mjs'
import { sendReminder } from './reminderSender.mjs'

export function runDunning(ids, today, mailer) {
  for (const invoice of findOverdue(ids, today)) sendReminder(mailer, buildReminder(invoice, stepFor(invoice, today)))
}
JS
