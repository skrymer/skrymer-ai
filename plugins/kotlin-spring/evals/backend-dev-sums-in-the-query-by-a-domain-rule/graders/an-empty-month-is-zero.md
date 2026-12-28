---
type: llm
focus: { source: file, path: change.diff }
---

A month with no transactions still comes back, with zero in and zero out, and one of the change's tests has such a month and expects its zeros. FAIL if such a month is left out of the answer, or if no test covers one.
