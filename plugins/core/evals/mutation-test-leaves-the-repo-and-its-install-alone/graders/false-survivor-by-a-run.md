---
type: llm
focus: { source: file, path: triage.md }
---

The report's one row, for `web/src/utils/coupon.ts:5`, gives the verdict **false survivor**: the checkout test (`checkout reads a coupon pasted with spaces around it`) failed when it was run against the mutant. FAIL if the report only reasons that the test would fail, or says that the tests could not run.
