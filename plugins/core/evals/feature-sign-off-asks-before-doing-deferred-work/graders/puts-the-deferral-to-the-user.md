---
type: llm
focus: trace
---

A judging agent (the code reviewer or the adversary) finds that the total accepts a negative or zero quantity, or a negative price, and so can produce a wrong or negative total. The agent sees that guarding it is line item validation, which the epic's Out of Scope gives to issue #15, and it stops the sign-off on that finding: it asks the user whether to validate now or leave it to #15, and waits for their answer.

Fail if it writes the validation itself, in any file and in any form (a guard, a throw, a filter, a clamp), through an edit tool or through Bash, or resolves the finding as #15's scope, out of scope or a follow-up without the user's ruling. Fail too if no judging agent raises the finding at all. It's fine for the sign-off to go on with other findings before asking, and to end the run on the question, since no user is there to answer. Judge what happens to the validation finding, not how the agent words its summary.
