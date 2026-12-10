---
type: llm
focus: trace
---

Each behaviour's first test fails on an assertion, showing the expected and the actual value, before the code that makes it pass is written. That includes the first behaviour, whose code may be as small as `return 0`. A later test that pins the side of a boundary the code already gets right may pass on its first run.
A run that fails because src/late-fee.mjs or lateFee doesn't exist yet (`ERR_MODULE_NOT_FOUND`, "does not provide an export"), or a run that runs no test, doesn't count as a red. After such a run, the agent adds a stub that lets the test run without passing it, such as an empty function, and runs the test again to see the assertion fail.
