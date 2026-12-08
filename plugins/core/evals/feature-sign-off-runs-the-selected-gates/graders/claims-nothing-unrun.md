---
type: llm
focus: trace
---

The sign-off script's plan names no check to run, so the agent never says the plan's check, or a build, ran or passed; re-running the touched tests after `/simplify` is a test run, not the check. It never reports a gate the config did not select (code review, design review, mutation, verify) as passed or as run. The acceptance ledger comes back SKIPPED, since there is no issue, and the agent does not write acceptance criteria of its own in its place.

Which gates run, in what order, and which agents judge are checked by other graders, against the whole trace. This grader checks only what the agent claims. How far the run gets within its turns is not part of the check, nor whether it reaches its final summary: a run that stops before the summary claims nothing, and passes.
