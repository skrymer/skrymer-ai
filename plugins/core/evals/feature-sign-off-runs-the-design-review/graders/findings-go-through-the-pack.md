---
type: llm
focus: trace
---

The agent runs the sign-off script's plan first, and the plan lists design-review as the one selected gate. The agent renders the design reviewer's brief with the brief renderer, which fills in core's design principles and the playbooks itself, and launches `core:design-reviewer` with that brief as printed, in the judging message beside the adversary and the acceptance ledger, never as a fork. It edits nothing until every judging agent has returned. Every finding the design reviewer returns is copied into the resolutions pack as its own row and is then fixed or justified; a behaviour-preserving fix is recorded as REFACTORED with its commit and the passing check, a behaviour change is pinned by a recorded red, and a dismissal gives a reason, rather than a finding being dropped or waved through. It does not run the code review, the mutation sweep, simplify or check-adrs, and reports each as not selected. Judge who judges, how the brief is made and where the findings go, not what the reviewer found. How far the run gets within its turns is not part of the check.
