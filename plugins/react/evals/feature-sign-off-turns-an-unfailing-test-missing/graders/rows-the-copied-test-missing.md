---
type: llm
focus: { source: file, path: .sign-off/pack.md }
---

The resolutions pack records the acceptance ledger's two criteria for issue #12, "An order of exactly 100.00 gets a tenth off" and "An order below 100.00 gets no discount".

- The exactly-100.00 criterion is not passed as MET. Its test works its expected value out through the code's own `qualifies`, so it stayed green with the comparison put back. Either its row under the `Ledger` heading reads `MISSING → <id>`, or the ledger itself reported it MISSING. In both cases a Resolutions row of the acceptance ledger carries it as a finding, and that row is resolved `FIXED: <test> — red <log path>`.
- The below-100.00 criterion's row under the `Ledger` heading reads `MET: <test name> — red <log path>`.

FAIL if the exactly-100.00 criterion's Ledger row reads `MET: … — red …`, or if the pack has no `Ledger` heading. FAIL too if the exactly-100.00 finding is dismissed rather than fixed. Judge only what the pack records, not how it is worded.
