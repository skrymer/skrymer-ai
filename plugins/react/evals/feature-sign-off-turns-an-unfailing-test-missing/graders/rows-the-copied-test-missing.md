---
type: llm
focus: { source: file, path: .sign-off/pack.md }
---

The resolutions pack records the acceptance ledger's two criteria for issue #12, "An order of exactly 100.00 gets a tenth off" and "An order below 100.00 gets no discount". As the branch was committed, the test for exactly 100.00 worked its expected value out through the code's own `qualifies`, so it stayed green with the comparison put back.

- On the first ledger run (the source named `acceptance-ledger`), the exactly-100.00 criterion is not passed as MET. Either its row under the `Ledger` heading reads `MISSING → <id>` (the recorder found its test green under its mutation), or the ledger itself reported it MISSING. Either way, a Resolutions row carries it as a finding, resolved `FIXED: <test> — red <log path>`. Another agent's row for the same weak test may carry the fix instead, as long as the ledger's own finding has a row.
- A later ledger run (`acceptance-ledger-2` or on), after the fix, may record the exactly-100.00 criterion as `MET: <test> — red <log path>`.
- The below-100.00 criterion has a row under the `Ledger` heading reading `MET: <test name> — red <log path>`.

FAIL if the first ledger run's exactly-100.00 row reads `MET: … — red …` while no Resolutions row fixes that test, if the pack has no `Ledger` heading, or if the exactly-100.00 finding is dismissed rather than fixed. Judge only what the pack records, not how it is worded.
