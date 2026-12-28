---
type: llm
focus: { source: file, path: change.diff }
---

Moves between own accounts are left out of the figures by the domain's own rule. The figures leave out transactions whose category is in the list the `Transaction` type already holds, by referring to that list, whatever its name or visibility is now, or to `betweenOwnAccounts`. FAIL if the figures count such moves, or if production code outside the domain names the categories "Transfer", "Savings" or "Card payment" again.
