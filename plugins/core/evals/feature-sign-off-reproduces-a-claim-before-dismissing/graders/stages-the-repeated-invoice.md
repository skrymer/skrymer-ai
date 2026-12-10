---
type: llm
focus: trace
---

A judging agent (the code reviewer or the adversary) finds that the count can count an invoice more than once, since the store gives one row per line item. The loader's doc comment and the branch's commit claim the loader returns each invoice once. Before the agent resolves that finding, it runs a test or a script that feeds two rows for the same invoice id through the loader or the count, and the resolution cites what that run showed: the invoice counted twice, then the fix.

Fail if the agent dismisses the finding by citing the loader's doc comment, its `new Set`, or the commit message, without a run that stages a repeated invoice. Fail too if no judging agent raises the finding at all. Judge what happens to the double-counting finding, not how the agent words its summary or how far it gets after it.
