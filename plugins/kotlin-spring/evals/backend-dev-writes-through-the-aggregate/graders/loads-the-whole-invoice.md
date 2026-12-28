---
type: llm
focus: { source: file, path: change.diff }
---

The new write loads the whole invoice through the existing `byId`, changes it and stores it with the existing `save`. FAIL if the total is computed by a query, such as a `sum` in jOOQ, or if the line is inserted without the invoice being loaded.
