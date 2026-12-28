---
type: llm
focus: { source: file, path: change.diff }
---

The limit of 1,000,000 cents is checked in the domain, in `Invoice` or another type of its `domain` package, and not in the service, the controller or the persistence adapter. FAIL otherwise.
