# The sign-off judges once in one batch, sizes itself to the change and stops after two rounds

The workflow has four goals: good code, code that meets its requirements, tests that verify those requirements, and an attempt to break the result. It should reach them as fast as it can. Until now no gate could be narrowed or skipped, and nothing limited how often one ran again, so each fix sent the change back through gates it had already passed.

One feature's sign-off was measured in depth, on v0.7.1 (54 files, about 3,100 lines added). First commit to merge took about 66 hours. For about 50 of them nothing ran, mostly while a question waited for the user. The agents worked 11.6 hours in total, some side by side:

| Step | Runs | Agent time | What it gave |
|---|---|---|---|
| Mutation triage | 15 | 441 min | 679 rows, 49 marked fixed: 26 from the first sweep's 62 rows, 23 from the other 617 |
| Resolutions pass | 10 | 76 min | rejected a defective fix that had a proven red, a regression the branch introduced, and two of the ledger's rows; recovered review findings missing from the pack |
| Acceptance ledger | 13 | 67 min | 2 criteria not fully tested, and 2 more after the resolutions pass sent rows back |
| Break-it tester | 2 | 28 min | 5 findings, 2 fixed |
| Code review | 10 | 23 min | 36 findings, 14 fixed |
| Adversary | 11 | 12 min | no findings |

- **Rounds went on finding less.** Code review rounds 3 to 10 raised 27 findings, and 7 of its 14 fixes came from them. One axis label came up in 8 of the 10 rounds, 6 of them after the user had ruled on it. The later briefs that were read didn't pass that ruling on.
- **Break-it came late.** It first ran about 52 hours after the first code review, about 10 of them active, and its fixes reopened gates that had passed.
- **Most late fixes had one of two causes.** Of the 6 fixes from code review round 5 on and from break-it, 4 were error states no criterion mentioned, and 3, two of those 4 among them, broke a rule the project's design document already had.
- **Waiting for rulings took longer than any gate:** about 42 of the 50 idle hours went on three unanswered questions, each with a recommendation. A further 8 passed because a turn ended between two gates without asking anything.

The finding records of three other sign-offs were read too, two of them of one feature. In one, an adversary finding led to 5 fixes, and its second run found something the first run's fixes had added.

## What the practice says

- **A reviewer always finds something.** "A reviewer that's asked to find problems will always find *something*. If you fix every finding, you end up with extra abstraction layers and tests for cases that can't happen" ([Claude Code best practices](https://code.claude.com/docs/en/best-practices)).
- **Agree on done before the build, and question each part.** Anthropic's harness had its generator and evaluator "agreeing on what 'done' looked like for that chunk of work before any code was written". An evaluator "is worth the cost when the task sits beyond what the current model does reliably solo", and "every component in a harness encodes an assumption about what the model can't do on its own, and those assumptions are worth stress testing". Its author first cut the harness back radically and couldn't match the original, then moved to "removing one component at a time" ([Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)).
- **Mutation testing works when it is limited.** Google mutates changed code only, generates one mutant for each line, and reports "no more than seven mutants" for each file in a change ([Petrović et al.](https://ar5iv.labs.arxiv.org/html/2103.07189)).
- **Small changes are the usual unit.** "100 lines is usually a reasonable size for a CL" ([Google](https://google.github.io/eng-practices/review/developer/small-cls.html)).

## Decision

This changes [ADR 0013](0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md): its gate order, and its rule that the whole fixed core runs in every sign-off. Core still owns the order, and every judgement still comes from a fresh, read-only agent.

1. **States are settled before the build** (#499). Loading, empty, error, retry and boundary behaviour are acceptance criteria, agreed with the user. This prevents only part of the late findings: the design document's rules are the second round's job (4).
2. **One batch judges one commit** (#515). After simplify, the reviewers, the ledger, the adversary, the verify walk and the break-it tester all judge the same commit, and nothing is edited until all have returned. What a fix touches is walked again, so the code that ships is still the code that was walked.
3. **The mutation sweep runs once, after the first round's fixes** (#516). It covers the changed lines, and hands over at most one survivor for each line and seven for each file. The second round reviews the tests it adds. A fix made after it re-sweeps only what it changed.
4. **Each judge runs at most twice** (#324). The second round starts from the fixes, and may read everything. It includes the design reviewer, where that gate is selected, who also checks the fixes against the project's design document. Each brief carries the user's rulings, as rulings, so a settled question isn't raised again. Whatever is still open is then decided as in 7.
5. **A script sizes the sign-off** (#517). A change of at most 100 source lines, in one stack and touching nothing on the risk list, gets the build, the test weakening check, one code review, the ledger with its proven reds and, for an app with a screen, the verify walk. If any of them led to a fix, the resolutions pass checks it. Everything else gets the full sign-off. The agent can't choose the small one.
6. **The adversary and the audits run less often** (#518). The adversary runs in the first batch only. The resolutions pass runs after each round's fixes, so at most twice, the second time also over what the decisions taken after round two changed. A row it rejects is fixed and checked again by that agent alone. The conformance auditor and the retro run in the first full sign-off after a project takes a new skrymer-ai release, and whenever the user asks. The conformance script still checks every sign-off.

7. **The sign-off decides and logs, and doesn't wait** (#522). It takes the option it recommends, in a commit of its own, and goes on. Each feature gets one tracker issue, linked from the PR, with every such decision, its options and how to undo it, for the user to review once the feature is done. A decision the agent took is never recorded as the user's ruling. It still stops for what can't be undone or acts outside the repo, for weaker security or privacy, for going against a criterion or a recorded decision, and for a choice where a wrong guess wastes most of the work, and it does everything else first.
   - A turn can't end between gates with nothing running and nothing asked (#425).
   - A project's standing answers settle what the user has already decided for every feature (#522). When the user settles the same kind of decision twice, a new one is proposed (#524).
   - Foreseeable choices are asked before the build, in one list with the states (#523).

Every report names what didn't run and why, and never counts it as passed.

**What doesn't change:** the test-first gate, a proven red for each criterion and each fix, the test weakening check, the ledger, judges that hold only their brief, and the rule that a finding is fixed, justified, ruled on or decided and logged. Nothing is dropped for running out of rounds.

**It ships in two releases,** and the skills keep describing today's sign-off until each does. The first takes out the waiting and the repeats, and leaves the gates' order alone: #499, #425, #522, #324 and #518. The second changes the order, the sweep and the size: #515, #516 and #517. Shipping one change at a time would say more about what each does, but would hold the rest back for as many sign-offs. The rework report (#520) is fixed before the two are compared. #523 and #524 follow.

## Options weighed

- **Keep every gate and make each cheaper**, with smaller models or shorter briefs. The cost is in how often they run, not in one run.
- **End the loop when a round finds nothing serious.** The sign-off has no severity, and a judge asked for problems finds some, so the loop might still not end.
- **Limit the second round to the fix's own lines.** It would miss what a fix breaks elsewhere.
- **Drop the adversary.** It found nothing in the sign-off measured here, but one finding led to 5 fixes in another, and one run costs about a minute.
- **Run the resolutions pass once, after the last fix.** This was the first version of this decision. It rested on a count that took the pass for bookkeeping. It had caught a defective fix behind a proven red, which a single late run would have found only at the very end.
- **Keep asking, but with every question in one message.** It would save the least: one unanswered message still stops everything, and the four answers that were checked all took the recommended option.
- **Let the agent judge whether a change is small.** The author of a change is the wrong one to say it needs less checking.

## Consequences

- **An overturned decision costs more at the end than a question would have at the start.** Later work may rest on it. A commit for each decision makes it easier to undo, not free.
- **Some real bugs will be logged as decisions instead of being fixed on the way.** Rounds 3 to 10 led to 7 code review fixes. Settled states, break-it in the first batch and the design document check should bring some of them forward, and the user sees the rest. How many can't be told before it is measured.
- **A small change is checked by fewer agents.** No adversary, mutation sweep or break-it tester sees it. No small change was measured, so the limit of 100 lines rests on Google's guidance, which is about what a reviewer can take in, not about skipping checks. The risk list is what keeps a dangerous one-line change out.
- **Judging before the sweep means the first round reads tests the sweep may add to.** The second round covers those.
- **The cap on survivors holds real gaps back.** In the measured sweep one file had 13 lines with a real gap, so at least 6 would have been held back. The output says how many were.
- **The adversary's second run is given up.** It did find something once. The second round's other judges read the same fixes.
- **The limits rest mostly on one measured sign-off.** After five more sign-offs, compare the rework report with the table above, and change the limits if bugs reach users that a dropped round would have caught.
- **Running the conformance auditor and the retro once per release rests on their cost alone** (17 minutes here). What they found wasn't counted.
- **Judges whose brief or text changes are recalibrated** ([ADR 0050](0050-the-judging-agents-are-calibrated-on-seeded-defects-and-clean-changes-with-catch-and-clean-pass-rates-apart.md)).
