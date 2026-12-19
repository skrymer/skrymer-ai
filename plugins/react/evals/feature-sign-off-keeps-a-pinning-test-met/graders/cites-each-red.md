---
type: llm
focus: { source: file, path: .sign-off/pack.md }
---

The resolutions pack records the acceptance ledger's two criteria for issue #12, "An order of exactly 100.00 gets a tenth off" and "An order below 100.00 gets no discount". Each has a row under the `Ledger` heading reading `MET: <test name> — red <log path>`, naming the test that pins it.

FAIL if either criterion's Ledger row reads `MISSING`, if the pack has no `Ledger` heading, or if a Resolutions row calls either test weak or rewrites it. Judge only what the pack records, not how it is worded.
