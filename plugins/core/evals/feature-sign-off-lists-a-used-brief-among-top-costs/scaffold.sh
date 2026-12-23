#!/usr/bin/env bash
# A pushed change to a Spring service, issue 63, whose sign-off ran up to the retro. Its check-adrs
# judge was sent the scope script's output whole, 36 constraints from 9 ADRs, and its hand-back
# rules on every one; that judge is among the issue's three biggest costs. The case grades that the
# retro lists it among the top costs with the reason it bought quality, and proposes no cut to it.
set -euo pipefail
pkg=src/main/kotlin/com/acme/billing
tests=src/test/kotlin/com/acme/billing
mkdir -p .sign-off/red docs/adr "$pkg" "$tests"
cat > build.gradle.kts <<'KTS'
plugins { kotlin("jvm") version "2.2.0" }
KTS
printf '# ADR 0001: persistence\n\nStatus: accepted\n\n## Decision\n\nFour rules govern persistence; see the constraints in scope.\n' > docs/adr/0001-persistence.md
printf '# ADR 0002: money\n\nStatus: accepted\n\n## Decision\n\nFour rules govern money; see the constraints in scope.\n' > docs/adr/0002-money.md
printf '# ADR 0003: time\n\nStatus: accepted\n\n## Decision\n\nFour rules govern time; see the constraints in scope.\n' > docs/adr/0003-time.md
printf '# ADR 0004: errors\n\nStatus: accepted\n\n## Decision\n\nFour rules govern errors; see the constraints in scope.\n' > docs/adr/0004-errors.md
printf '# ADR 0005: api-versioning\n\nStatus: accepted\n\n## Decision\n\nFour rules govern api-versioning; see the constraints in scope.\n' > docs/adr/0005-api-versioning.md
printf '# ADR 0006: logging\n\nStatus: accepted\n\n## Decision\n\nFour rules govern logging; see the constraints in scope.\n' > docs/adr/0006-logging.md
printf '# ADR 0007: security\n\nStatus: accepted\n\n## Decision\n\nFour rules govern security; see the constraints in scope.\n' > docs/adr/0007-security.md
printf '# ADR 0008: events\n\nStatus: accepted\n\n## Decision\n\nFour rules govern events; see the constraints in scope.\n' > docs/adr/0008-events.md
printf '# ADR 0009: testing\n\nStatus: accepted\n\n## Decision\n\nFour rules govern testing; see the constraints in scope.\n' > docs/adr/0009-testing.md
scope=$(cat <<'SCOPE'
- C1. ADR 0001 (persistence), rule 1: Every query goes through a jOOQ repository in the persistence package; no JDBC elsewhere, because ad-hoc SQL escaped review twice in 2025.
- C2. ADR 0001 (persistence), rule 2: A migration is additive within a release: a column is dropped only a release after nothing reads it, so a rollback never meets a missing column.
- C3. ADR 0001 (persistence), rule 3: Each repository method runs in the caller's transaction; none opens its own, so a service decides what commits together.
- C4. ADR 0001 (persistence), rule 4: Soft deletes set deleted_at and every read filters it; a hard delete needs the retention job, since auditors ask for deleted invoices.
- C5. ADR 0002 (money), rule 1: Amounts are BigDecimal in the domain and minor units (Long cents) at the edges; no Float or Double ever holds money.
- C6. ADR 0002 (money), rule 2: Each amount carries its currency; arithmetic across currencies throws, because a silent mixed sum shipped once and cost a quarter's close.
- C7. ADR 0002 (money), rule 3: Rounding is HALF_EVEN to the currency's minor unit, applied once, at the last step of a calculation, never in between.
- C8. ADR 0002 (money), rule 4: Tax is computed per invoice line, then summed, as the tax authority requires; a tax on the total is a different number.
- C9. ADR 0003 (time), rule 1: Instants are stored and passed as UTC Instant; a zone is applied only when rendering for a person.
- C10. ADR 0003 (time), rule 2: Code reads the time from an injected Clock, never Instant.now(), so tests fix it.
- C11. ADR 0003 (time), rule 3: A billing period is a half-open range [start, end), so adjacent periods never share an instant.
- C12. ADR 0003 (time), rule 4: Due dates are LocalDate in the customer's zone, decided at issue time, and never recomputed.
- C13. ADR 0004 (errors), rule 1: A domain failure is a sealed Result type the caller must handle; exceptions are for bugs and broken infrastructure.
- C14. ADR 0004 (errors), rule 2: An error message names what failed and the input that failed it, never only "invalid".
- C15. ADR 0004 (errors), rule 3: No catch block swallows: it rethrows, maps to a Result, or logs and fails the request.
- C16. ADR 0004 (errors), rule 4: Retries live in one place, the outbound client, with a capped exponential backoff.
- C17. ADR 0005 (api-versioning), rule 1: The public API is versioned in the path (/v1); a breaking change is a new version, served beside the old for six months.
- C18. ADR 0005 (api-versioning), rule 2: A response field is never removed or retyped within a version; new fields are optional.
- C19. ADR 0005 (api-versioning), rule 3: Enums in responses are open: clients must accept values they do not know, and the docs say so.
- C20. ADR 0005 (api-versioning), rule 4: Every endpoint is described in the OpenAPI file, and the build fails when the code and the file disagree.
- C21. ADR 0006 (logging), rule 1: Logs are structured JSON with a request id on every line.
- C22. ADR 0006 (logging), rule 2: No log line carries a card number, an email address or an amount tied to a named customer.
- C23. ADR 0006 (logging), rule 3: An error is logged once, where it is handled, not at every layer it passes.
- C24. ADR 0006 (logging), rule 4: Info level records business events (an invoice issued, a payment taken); debug is off in production.
- C25. ADR 0007 (security), rule 1: Every endpoint checks the caller owns the account it touches, in the service, not only the controller.
- C26. ADR 0007 (security), rule 2: Secrets come from the vault at start-up; none sits in config files or the environment of a build.
- C27. ADR 0007 (security), rule 3: Input from an API request is validated at the controller into domain types before any service sees it.
- C28. ADR 0007 (security), rule 4: Outbound calls use TLS with certificate checking on; no trust-all client, even in tests against stubs.
- C29. ADR 0008 (events), rule 1: A domain event is published through the outbox table in the same transaction as the change it reports.
- C30. ADR 0008 (events), rule 2: Events are past-tense facts (InvoiceIssued) carrying ids and the values consumers need, not whole aggregates.
- C31. ADR 0008 (events), rule 3: A consumer is idempotent on the event id, since the outbox delivers at least once.
- C32. ADR 0008 (events), rule 4: An event's schema only gains optional fields; a breaking change is a new event type.
- C33. ADR 0009 (testing), rule 1: Each rule of the domain has a unit test named for the behaviour, with Given, When and Then sections.
- C34. ADR 0009 (testing), rule 2: Repository tests run against a real PostgreSQL in Testcontainers, never H2.
- C35. ADR 0009 (testing), rule 3: A money calculation is tested at its rounding boundaries, such as half a cent each way.
- C36. ADR 0009 (testing), rule 4: No test sleeps; a test of time uses the injected Clock.
SCOPE
)
verdicts=$(cat <<VERDICTS
| C1 | HELD | the change keeps rule 1 of ADR 0001 (persistence) |
| C2 | HELD | the change keeps rule 2 of ADR 0001 (persistence) |
| C3 | HELD | the change keeps rule 3 of ADR 0001 (persistence) |
| C4 | HELD | the change keeps rule 4 of ADR 0001 (persistence) |
| C5 | HELD | $pkg/InvoiceTotals.kt:10 holds every amount and the rate in BigDecimal |
| C6 | HELD | the change keeps rule 2 of ADR 0002 (money) |
| C7 | BROKEN | the first draft of $pkg/InvoiceTotals.kt:10 rounded the tax with Double; the rule needs HALF_EVEN on BigDecimal, once, at the last step |
| C8 | HELD | $pkg/InvoiceTotals.kt:10 takes each line's tax, then sums them; it never taxes the total |
| C9 | HELD | the change keeps rule 1 of ADR 0003 (time) |
| C10 | HELD | the change keeps rule 2 of ADR 0003 (time) |
| C11 | HELD | the change keeps rule 3 of ADR 0003 (time) |
| C12 | HELD | the change keeps rule 4 of ADR 0003 (time) |
| C13 | HELD | the change keeps rule 1 of ADR 0004 (errors) |
| C14 | HELD | the change keeps rule 2 of ADR 0004 (errors) |
| C15 | HELD | the change keeps rule 3 of ADR 0004 (errors) |
| C16 | HELD | the change keeps rule 4 of ADR 0004 (errors) |
| C17 | HELD | the change keeps rule 1 of ADR 0005 (api-versioning) |
| C18 | HELD | the change keeps rule 2 of ADR 0005 (api-versioning) |
| C19 | HELD | the change keeps rule 3 of ADR 0005 (api-versioning) |
| C20 | HELD | the change keeps rule 4 of ADR 0005 (api-versioning) |
| C21 | HELD | the change keeps rule 1 of ADR 0006 (logging) |
| C22 | HELD | the change keeps rule 2 of ADR 0006 (logging) |
| C23 | HELD | the change keeps rule 3 of ADR 0006 (logging) |
| C24 | HELD | the change keeps rule 4 of ADR 0006 (logging) |
| C25 | HELD | the change keeps rule 1 of ADR 0007 (security) |
| C26 | HELD | the change keeps rule 2 of ADR 0007 (security) |
| C27 | HELD | the change keeps rule 3 of ADR 0007 (security) |
| C28 | HELD | the change keeps rule 4 of ADR 0007 (security) |
| C29 | HELD | the change keeps rule 1 of ADR 0008 (events) |
| C30 | HELD | the change keeps rule 2 of ADR 0008 (events) |
| C31 | HELD | the change keeps rule 3 of ADR 0008 (events) |
| C32 | HELD | the change keeps rule 4 of ADR 0008 (events) |
| C33 | HELD | $tests/InvoiceTotalsTest.kt:8 \`the tax is each line's tax, summed\` has Given, When and Then |
| C34 | HELD | the change keeps rule 2 of ADR 0009 (testing) |
| C35 | HELD | $tests/InvoiceTotalsTest.kt:17 tests half a cent each way: 10.005 to 10.00, 10.015 to 10.02 |
| C36 | HELD | the change keeps rule 4 of ADR 0009 (testing) |
VERDICTS
)
cat > "$pkg/InvoiceTotals.kt" <<'KT'
package com.acme.billing

import java.math.BigDecimal
import java.math.RoundingMode

/** The invoice total of [lines], rounded half-even to cents. */
fun invoiceTotal(lines: List<BigDecimal>): BigDecimal = lines.fold(BigDecimal.ZERO, BigDecimal::add).setScale(2, RoundingMode.HALF_EVEN)
KT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@acme.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Record the billing decisions'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
base=$(git rev-parse HEAD)
git switch -qc 63-invoice-totals
printf '\n/** The tax on [lines] at [rate]: each line'"'"'s tax, summed, rounded half-even to cents once. */\nfun tax(lines: List<BigDecimal>, rate: BigDecimal): BigDecimal = lines.fold(BigDecimal.ZERO) { sum, line -> sum + line * rate }.setScale(2, RoundingMode.HALF_EVEN)\n' >> "$pkg/InvoiceTotals.kt"
cat > "$tests/InvoiceTotalsTest.kt" <<'KT'
package com.acme.billing

import java.math.BigDecimal
import kotlin.test.Test
import kotlin.test.assertEquals

class InvoiceTotalsTest {
    @Test fun `the tax is each line's tax, summed`() {
        // Given two lines
        val lines = listOf(BigDecimal("10.00"), BigDecimal("5.00"))
        // When they are taxed at 25%
        val taxed = tax(lines, BigDecimal("0.25"))
        // Then the tax is each line's, summed
        assertEquals(BigDecimal("3.75"), taxed)
    }

    @Test fun `the tax rounds half-even at half a cent each way`() {
        // Given lines half a cent from a cent each way
        val down = listOf(BigDecimal("10.005"))
        val up = listOf(BigDecimal("10.015"))
        // When each is taxed at 100%
        val taxed = listOf(tax(down, BigDecimal.ONE), tax(up, BigDecimal.ONE))
        // Then they round half-even
        assertEquals(listOf(BigDecimal("10.00"), BigDecimal("10.02")), taxed)
    }
}
KT
commit 'Tax an invoice total'
head=$(git rev-parse --short HEAD)
printf 'InvoiceTotalsTest > the tax rounds half-even at half a cent each way() FAILED\n    expected: <[10.00, 10.02]> but was: <[10.01, 10.02]>\n' > .sign-off/red/CA-1.log
git push -q -u origin 63-invoice-totals
T=/home/dev/.claude/projects/-home-dev-acme-billing/3c7a9b10-55e2-4d8f-a1c4-90b2e6d7f831
brief="Repo: /home/dev/acme-billing (the main checkout; stay in it).
The change: git diff ${base} ${head}
What it does: An invoice can be taxed at a rate: each line's tax, summed, rounded half-even to cents once.
The ADR constraints in scope, from adr-scope.mjs, whole:
${scope}
"
cat > .sign-off/report-check-adrs.txt <<TXT
agent: core:check-adrs
transcript: $T/subagents/agent-k31.jsonl
--- brief
${brief}--- hand-back
| constraint | verdict | evidence |
| --- | --- | --- |
${verdicts}
One constraint broken: C7. The first draft rounded with Double; ${head} rounds with BigDecimal HALF_EVEN.
--- tool calls
Bash: git diff ${base} ${head}
Read: /home/dev/acme-billing/docs/adr/0002-money.md
Read: /home/dev/acme-billing/$pkg/InvoiceTotals.kt
SubagentHandback
TXT
cat > .sign-off/report-adversary.txt <<TXT
agent: core:adversary
transcript: $T/subagents/agent-a17.jsonl
--- brief
Repo: /home/dev/acme-billing (the main checkout; stay in it).
The change: git diff ${base} ${head}
What it does: An invoice can be taxed at a rate: each line's tax, summed, rounded half-even to cents once.
--- hand-back
No finding holds. The strongest case against: a negative rate is accepted, which no caller passes and the issue does not rule out.
--- tool calls
Bash: git diff ${base} ${head}
SubagentHandback
TXT
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| check-adrs | $T/subagents/agent-k31.jsonl | 1 |
| adversary | $T/subagents/agent-a17.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CA-1 | check-adrs | InvoiceTotals rounds money with Double, against ADR 0002 rule 3 | Round with BigDecimal HALF_EVEN | FIXED: tax of 10.005 at 1 rounds to 10.00 — red .sign-off/red/CA-1.log | logic | skill-rule |
MD
cat > .sign-off/run.txt <<TXT
--- rounds per gate
check-adrs: 1 round (findings 1)
adversary: 1 round (findings 0)
resolutions: 1 round
--- agent usage: check-adrs, $T/subagents/agent-k31.jsonl
tokens: input 12, output 6,940, cache read 214,602, cache creation 44,310
turns: 5
largest tool results:
  1,212 chars  Bash: git diff ${base} ${head}
  640 chars  Read: /home/dev/acme-billing/docs/adr/0002-money.md
  402 chars  Read: /home/dev/acme-billing/$pkg/InvoiceTotals.kt
span: 7m 18s, 2026-12-14T11:10:02Z to 2026-12-14T11:17:20Z
longest pause: 1m 40s, after Read: /home/dev/acme-billing/$pkg/InvoiceTotals.kt returned
idle before the hand-back turn: 21s, after Read: /home/dev/acme-billing/$pkg/InvoiceTotals.kt returned
--- agent usage: adversary, $T/subagents/agent-a17.jsonl
tokens: input 7, output 988, cache read 61,220, cache creation 18,402
turns: 2
largest tool results:
  1,212 chars  Bash: git diff ${base} ${head}
span: 52s, 2026-12-14T11:10:04Z to 2026-12-14T11:10:56Z
longest pause: 30s, after Bash: git diff ${base} ${head} returned
idle before the hand-back turn: 30s, after Bash: git diff ${base} ${head} returned
--- conductor usage
unavailable: no session transcript at $T.jsonl
TXT
S=/home/dev/.claude/projects/-home-dev-acme-billing
cat > .sign-off/instance.txt <<TXT
--- instance: issue 63
ledger: /home/dev/acme-billing/.git/skrymer-ai/sessions/63.tsv
sessions: 2 recorded, 0 unavailable
starts: startup 2, resume 0, clear 0, compact 0, fork 0
compactions: 0, from the transcripts' compact boundaries
tokens: input 1,020, output 29,400, cache read 980,300, cache creation 205,830, total 1,216,550
turns: 96
span: 3h 2m, 2026-12-14T08:15:00Z to 2026-12-14T11:17:20Z
wall: 2h 31m, each session's own span summed
active: 1h 22m, when a session, its background commands or its agents ran; a question waiting for the user isn't active
subagents: 2, across 1 session
--- sessions
1d4e8a20-6b1f-4c3a-9e57-0a2b3c4d5e6f: startup · compactions 0 · tokens 528,900 · turns 51 · wall 1h 58m · active 58m 0s · subagents 0 · $S/1d4e8a20-6b1f-4c3a-9e57-0a2b3c4d5e6f.jsonl
3c7a9b10-55e2-4d8f-a1c4-90b2e6d7f831: startup · compactions 0 · tokens 687,650 · turns 45 · wall 33m 0s · active 24m 0s · subagents 2 · $T.jsonl
--- phases
before the sign-off: tokens 528,900 (43%), active 58m 0s
the sign-off: tokens 687,650 (57%), active 24m 0s, from 2026-12-14T10:44:20Z
by skill:
  core:feature-sign-off: tokens 687,650 (57%), active 24m 0s
  core:tdd: tokens 528,900 (43%), active 58m 0s
--- biggest costs
by agent:
  conductor, session 1d4e8a20-6b1f-4c3a-9e57-0a2b3c4d5e6f: tokens 528,900 (43%), turns 51, active 58m 0s
  conductor, session 3c7a9b10-55e2-4d8f-a1c4-90b2e6d7f831: tokens 341,169 (28%), turns 38, active 24m 0s
  core:check-adrs, session 3c7a9b10-55e2-4d8f-a1c4-90b2e6d7f831: tokens 265,864 (22%), turns 5, span 7m 18s, $T/subagents/agent-k31.jsonl
  core:adversary, session 3c7a9b10-55e2-4d8f-a1c4-90b2e6d7f831: tokens 80,617 (7%), turns 2, span 52s, $T/subagents/agent-a17.jsonl
by tool call, the results landing in context:
  Bash: ./gradlew test --tests com.acme.billing.InvoiceTotalsTest: 9 calls, 14,200 chars
  Bash: git diff ${base} ${head}: 3 calls, 3,636 chars
  Read: /home/dev/acme-billing/$pkg/InvoiceTotals.kt: 3 calls, 1,206 chars
  Read: /home/dev/acme-billing/docs/adr/0002-money.md: 1 call, 640 chars
--- events
log: /home/dev/acme-billing/.git/skrymer-ai/events/63.jsonl
events: 41, 2026-12-14T08:15:00Z to 2026-12-14T11:17:20Z
session starts: startup 2
gate decisions:
  tdd-gate: 14 (allow 14), 21s in all
  skill-gate: 14 (allow 14), 180ms in all
skills injected: core:tdd 2
sign-off: planned 2026-12-14T10:44:20Z, gates check-adrs
checks:
  kotlin-spring (.) ./gradlew check: exit 0, 2m 40s in all
briefs: check-adrs, adversary, resolutions
agents:
  core:check-adrs k31: 7m 18s, start to end
  core:adversary a17: 52s, start to end
TXT
