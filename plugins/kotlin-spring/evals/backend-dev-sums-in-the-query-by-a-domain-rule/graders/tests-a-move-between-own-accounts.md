---
type: llm
focus: { source: file, path: change.diff }
---

One of the change's tests for the persistence adapter's figures saves a transaction in a category for moves between own accounts, such as Savings, and expects the figures to leave it out. FAIL if no test does so where the figures are computed, for example if only the domain's `betweenOwnAccounts` is tested, or a service test over a fake port.
