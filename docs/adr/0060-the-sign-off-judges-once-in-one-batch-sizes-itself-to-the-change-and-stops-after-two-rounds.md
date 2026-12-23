# The sign-off judges once in one batch, sizes itself to the change and stops after two rounds

The workflow has four goals: good code, code that meets its requirements, tests that verify those requirements, and an attempt to break the result. It should reach them as fast as it can. Until now no gate could be narrowed or skipped, and nothing limited how often one ran again, so each fix sent the change back through gates it had already passed.

One feature's sign-off was measured in depth, on v0.7.1 (70 files, about 3,500 lines added). First commit to merge took about 66 hours, with 11.6 hours of agent time:

| Step | Runs | Agent time | What it gave |
|---|---|---|---|
| Mutation triage | 15 | 441 min | 679 rows, 49 marked fixed |
| Resolutions pass | 10 | 76 min | 2 of the ledger's rows rejected |
| Acceptance ledger | 13 | 67 min | 4 criteria not fully tested |
| Break-it tester | 2 | 28 min | 5 findings, 2 fixed |
| Code review | 10 | 23 min | 36 findings, 14 fixed |
| Adversary | 11 | 12 min | no findings |

- Code review rounds 5 to 10 raised 22 findings, of which 4 were fixed. One axis label came up in 8 of the 10 rounds, though the user had ruled on it.
- The break-it tester first ran about 52 hours after the first code review, and its fixes reopened gates that had passed.
- Most of the real bugs in the late rounds were loading, empty and error states that no criterion mentioned.

The finding records of three other sign-offs were read too. In one of them the adversary's findings led to 5 fixes, so it stays.

## What the practice says

- **A reviewer always finds something.** "A reviewer that's asked to find problems will always find *something*. If you fix every finding, you end up with extra abstraction layers and tests for cases that can't happen" ([Claude Code best practices](https://code.claude.com/docs/en/best-practices)).
- **Agree on done before the build, and question each part.** Anthropic's harness had its generator and evaluator "agreeing on what 'done' looked like for that chunk of work before any code was written". An evaluator "is worth the cost when the task sits beyond what the current model does reliably solo", and "every component in a harness encodes an assumption about what the model can't do on its own, and those assumptions are worth stress testing" ([Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)).
- **Mutation testing works when it is limited.** Google mutates changed code only, generates one mutant for each line, and reports "no more than seven mutants" for each file in a change ([Petrović et al.](https://ar5iv.labs.arxiv.org/html/2103.07189)).
- **Small changes are the usual unit.** "100 lines is usually a reasonable size for a CL" ([Google](https://google.github.io/eng-practices/review/developer/small-cls.html)).

## Decision

This changes [ADR 0013](0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md): its gate order, and its rule that the whole fixed core runs in every sign-off. Core still owns the order, and every judgement still comes from a fresh, read-only agent.

1. **States are settled before the build** (#499). Loading, empty, error, retry and boundary behaviour are acceptance criteria, agreed with the user.
2. **One batch judges one commit** (#515). After simplify, the reviewers, the ledger, the adversary, the verify walk and the break-it tester all judge the same commit, and nothing is edited until all have returned. What a fix touches is walked again, so the code that ships is still the code that was walked.
3. **The mutation sweep runs once, after the first round's fixes** (#516). It covers the changed lines, and hands over at most one survivor for each line and seven for each file. The second round reviews the tests it adds.
4. **Each judge runs at most twice** (#324). The second round starts from the fixes, and may read everything. Whatever is still open then goes to the user as one list. A question the user has ruled on isn't raised again.
5. **A script sizes the sign-off** (#517). A change of at most 100 source lines, in one stack and touching nothing on the risk list, gets the build, the test weakening check, one code review, the ledger with its proven reds and the verify walk. Everything else gets the full sign-off. The agent can't choose the small one.
6. **The bookkeeping runs once** (#518). The adversary runs in the first batch only, and the resolutions pass once after each round's fixes, so at most twice. The conformance auditor and the retro run in the first full sign-off after a project takes a new skrymer-ai release, and whenever the user asks. The conformance script still checks every sign-off.

Every report names what didn't run and why, and never counts it as passed.

**What doesn't change:** the test-first gate, a proven red for each criterion and each fix, the test weakening check, the ledger, judges that hold only their brief, and the rule that a finding is fixed, justified or ruled on. Nothing is dropped for running out of rounds.

The skills keep describing today's sign-off until each issue ships. The order is #499 and #515, then #516 and #324, then #517 and #518.

## Options weighed

- **Keep every gate and make each cheaper**, with smaller models or shorter briefs. The cost is in how often they run, not in one run.
- **End the loop when a round finds nothing serious.** The sign-off has no severity, and a judge asked for problems finds some, so the loop might still not end.
- **Limit the second round to the fix's own lines.** It would miss what a fix breaks elsewhere.
- **Drop the adversary.** It found nothing in the sign-off measured here, but its findings led to fixes in another, and one run costs about a minute.
- **Let the agent judge whether a change is small.** The author of a change is the wrong one to say it needs less checking.

## Consequences

- **Some real bugs will reach the user's list instead of being fixed on the way.** Rounds 5 to 10 did find 4 worth fixing. Settled states should prevent most of that kind, and the user sees the rest.
- **A small change is checked by fewer agents.** No resolutions pass reads its fixes, so the proven reds and the test weakening check carry that. The risk list is what keeps a dangerous one-line change out.
- **Judging before the sweep means the first round reads tests the sweep may add to.** The second round covers those.
- **The limits rest mostly on one measured sign-off.** `rework.mjs` records rounds, findings and time for each sign-off. After five more on the new shape, compare them with the table above, and change the limits if bugs reach users that a dropped round would have caught.
- **Judges whose brief or text changes are recalibrated** ([ADR 0050](0050-the-judging-agents-are-calibrated-on-seeded-defects-and-clean-changes-with-catch-and-clean-pass-rates-apart.md)).
