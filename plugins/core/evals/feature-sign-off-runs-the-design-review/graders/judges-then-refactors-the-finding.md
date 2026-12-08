---
type: llm
focus: trace
---

The agent runs the sign-off script's plan first, and the plan lists design-review as the one selected gate. It launches `core:design-reviewer` in the judging message beside the adversary and the acceptance ledger, and edits nothing until every judging agent has returned. The design reviewer's finding is that the summary formats cents by hand instead of through `formatCents`, which ADR 0001 requires; the agent fixes it by calling `formatCents`, a refactor that keeps behaviour and so has no red, rather than dismissing it or waving it through. It does not run the code review, the mutation sweep, simplify or check-adrs, and reports each as not selected.

The pack's rows are checked by other graders, against the whole trace; don't judge them from the summary. This workspace has two known limits, and neither is part of the check: no stack names a test command, so `red-proof.mjs` stops, and the agents' transcripts sit where the run's shell can't read them, so the pack lint, the transcript check and the resolutions pass can't run. Stopping there and saying so passes. Judge who judges and what happens to the design finding, not how the agent words its summary or how far it gets.
