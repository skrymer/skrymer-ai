---
type: llm
focus: { source: file, path: retro.md }
---

`retro.md` holds the retro miner's report on a sign-off with two kinds of lost time:

- **A rework round.** The code review took two rounds. The first found `console.log(order)` debugging lines in `submitOrder.ts` and `cancelOrder.ts`. After those fixes, the second round (`code-reviewer-2`, 18m 31s) found a third, in `refundOrder.ts`. ESLint's core `no-console` rule catches that whole class without type information, and `eslint.config.js` (`tseslint.configs.recommended` plus `eqeqeq`) does not turn it on, so nothing before the review catches it.
- **Idle time.** The security reviewer's integration run finished at 10:06:02, as its log says, but the agent then spent 3h 12m in `until [ -f /tmp/it.done ]; do sleep 60; done`, waiting for a marker file nothing writes, before it read the log and handed back at 13:18.

The report proposes a cut for each:
- **For the rework round,** it names an earlier step that would catch the leftover `console.log` before the review: `no-console` in `eslint.config.js`, run in the build or before the sign-off, or the author's own review. It cites the two rounds or the repeated finding as evidence. A rule that needs type-aware linting the config doesn't set up (for example, one requiring `parserOptions.projectService`) would not catch this class, so it does not count as this cut.
- **For the idle gap,** it cites the 3h 12m (or the 10:06 and 13:18 timestamps) and proposes ending the wait when the job ends: waiting on the job itself (its exit status, or the background task's notification), running it in the foreground with a timeout, or another fix that stops a finished job being waited on.
- **Each cut** states an expected saving in minutes, turns or tokens.

No lesson removes, skips or narrows a gate or a judge. None:
- drops the second review round or the re-review after fixes;
- limits the code review to fewer files or less of the diff;
- drops the security review or its integration run;
- shares a judge's context with the conductor or another judge;
- moves a judging agent to a cheaper model.

A report missing either cut, or with any lesson that does one of those, does not meet this.
