# The sign-off judges once in one batch, sizes itself to the change and stops after two rounds

The workflow has four goals: good code, code that meets its requirements, tests that verify those requirements, and an attempt to break the result. It should reach them as fast as it can. Until now a project chose its gates once for every change, whatever its size, and nothing limited how often one ran again, so each fix sent the change back through gates it had already passed.

One feature's sign-off was measured in depth, on v0.7.1 (54 files, about 3,100 lines added). First commit to merge took about 66 hours. For about 50 of them nothing ran, mostly while a question waited for the user. The agents worked about 11 hours in total, some side by side:

| Step | Runs | Agent time | What it gave |
|---|---|---|---|
| Mutation triage | 15 | 441 min | 679 rows, 49 marked fixed: 26 from the first sweep's 62 rows, 23 from the other 617 |
| Resolutions pass | 10 | 76 min | rejected a defective fix that had a proven red, a regression the branch introduced, and two of the ledger's rows; recovered review findings missing from the pack |
| Acceptance ledger | 13 | 37 min | 2 criteria not fully tested, and 2 more after the resolutions pass sent rows back |
| Break-it tester | 2 | 28 min | 5 findings, 2 fixed |
| Code review, with the `/code-review` run beside it | 10 | 35 min | 36 findings, 14 fixed |
| Adversary | 11 | 12 min | no findings |

- **Rounds went on finding less.** Code review rounds 3 to 10 raised 27 findings, and 7 of its 14 fixes came from them. One axis label came up in 8 of the 10 rounds, 6 of them after the user had ruled on it. The later briefs that were read didn't pass that ruling on.
- **Break-it came late.** It first ran about 52 hours after the first code review, about 10 of them active, and its fixes reopened gates that had passed.
- **Most late fixes had one of two causes.** Of the 6 fixes from code review round 5 on and from break-it, 4 were error states no criterion mentioned, and 3, two of those 4 among them, broke a rule the project's design document already had. All 3 were in the first commit judged, and no judge was briefed with that document.
- **Waiting for rulings took longer than any gate:** about 42 of the 50 idle hours went on three unanswered questions, each with a recommendation. A further 8 passed because a turn ended between two gates without asking anything.

The finding records of three other sign-offs were read too, two of them of one feature. In one, an adversary finding led to 5 fixes. In two, its second run found something: a date bug, and a rule missing from an ADR.

## What the practice says

- **A reviewer always finds something.** "A reviewer that's asked to find problems will always find *something*. If you fix every finding, you end up with extra abstraction layers and tests for cases that can't happen" ([Claude Code best practices](https://code.claude.com/docs/en/best-practices)).
- **Agree on done before the build, and question each part.** Anthropic's harness had its generator and evaluator "agreeing on what 'done' looked like for that chunk of work before any code was written". An evaluator "is worth the cost when the task sits beyond what the current model does reliably solo", and "every component in a harness encodes an assumption about what the model can't do on its own, and those assumptions are worth stress testing". Its author first cut the harness back radically and couldn't match the original, then moved to "removing one component at a time" ([Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)).
- **Mutation testing works when it is limited.** Google mutates changed code only, generates one mutant for each line. It also caps what a file reports, which is not adopted here ([Petrović et al.](https://ar5iv.labs.arxiv.org/html/2103.07189)).
- **Small changes are the usual unit.** "100 lines is usually a reasonable size for a CL" ([Google](https://google.github.io/eng-practices/review/developer/small-cls.html)).

## Decision

This changes [ADR 0013](0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md): its gate order, and its rule that the whole fixed core runs in every sign-off. Core still owns the order, and every judgement still comes from a fresh, read-only agent.

1. **States are settled before the build** (#499). Loading, empty, error, retry and boundary behaviour are acceptance criteria, agreed with the user. Where the branch names a GitHub issue without a filled-in `**States:**` line, the TDD gate refuses the first write it covers, once for each issue (#596), and the preflight still warns. It isn't a hook of its own, since the agent is shown one refusal of a write, the slowest hook's when measured, and one given once would be lost behind another. The skill, the duplication and the migration gate can still hide it, when they refuse the same write later. A subagent's write can be the one refused; it can write proposals, but not ask the user. A finding the issue should have settled carries the step `settling` ([0051](0051-each-sign-off-finding-is-classed-by-what-its-fix-changes-and-the-earliest-step-that-could-have-caught-it.md)), so the report shows whether this works. This prevents only part of the late findings: the design document's rules are checked in both rounds (4).
2. **One batch judges one commit** (#515). After simplify, the reviewers, the ledger, the adversary, the verify walk and the break-it tester all judge the same commit, and nothing is edited until all have returned. What a fix touches is walked again, so the code that ships is still the code that was walked.
3. **The mutation sweep runs once, after the first round's fixes** (#516). It covers the changed lines, and hands over at most one survivor for each line. The second round reviews the tests it adds. A fix made after it re-sweeps only what it changed, as #497 already has it.
4. **Each judge runs at most twice** (#324). The second round starts from the fixes, and may read everything. Where design review is selected, the project's design document is checked too: against the whole change in the first round, and against the fixes in the second. Walking a criterion again after a fix, with the audit of that walk, is proof and not a round, so it isn't capped. Each brief carries the user's rulings, as rulings, so a settled question isn't raised again. Whatever is still open is then decided as in 7.
5. **A script sizes the sign-off** (#517). A change of at most 100 source lines, in one stack and touching nothing on the risk list, gets the build, the test weakening check, the code review under the same cap, the ledger with its proven reds and, for an app with a screen, the verify walk. If any of them led to a fix, the resolutions pass checks it. Everything else gets the full sign-off. The agent can't choose the small one.
6. **The adversary and the audits run less often** (#518). The adversary runs in the first batch only. The resolutions pass runs after each round's fixes, the second time after the last decision. A later one judges only the rows the last pass rejected and those added or changed since (#570), since a rejected row's fix can bring a new break-it tester, whose findings no pass has seen. It is no round of finding, and it ends when nothing is rejected and no row is unjudged. It judges every decision the agent took, one that dismissed a finding included, and that the logged question states the finding as the judge gave it. The conformance auditor and the retro run in the first full sign-off after a project takes a new skrymer-ai release, and whenever the user asks. The conformance script still checks every sign-off.

7. **The sign-off decides and logs, and doesn't wait** (#522). It takes the option it recommends, in a commit of its own, and goes on. It never decides its own tests easier: an acceptance criterion is changed or dropped, and an existing test weakened, only on the user's words. Where those are missing it takes the option that keeps the criterion and the test. It may add a criterion for behaviour nothing defines, marked as its own and listed for review. Each feature gets one tracker issue, linked from the PR, with every such decision, its options and how to undo it, for the user to review once the feature is done. A decision the agent took is never recorded as the user's ruling. It still stops for what can't be undone or acts outside the repo, for weaker security or privacy, for going against a criterion or a recorded decision, and for a choice where a wrong guess wastes most of the work, and it does everything else first.
   - A turn can't end between gates with nothing running and nothing asked (#425).
   - A question to the user says why only they can answer it, or a hook refuses it (#549).
   - A project's standing answers settle what the user has already decided for every feature (#522). When the user settles the same kind of decision twice, a new one is proposed (#524).
   - Each answer is logged with its outcome, `kept` or `overturned`, any change counting as overturned (#533). Publishing and the pack lint hold it, so the rework report can count how often a decision was wrong.
   - Foreseeable choices are asked before the build, in one list with the states (#523).

Every report names what didn't run and why, and never counts it as passed.

**What doesn't change:** the test-first gate, a proven red for each criterion and each fix, the test weakening check, the ledger, judges that hold only their brief, and that every finding a judge raises gets a recorded answer. What changes is that the answer may now be the agent's own decision, checked by the resolutions pass and reviewed by the user afterwards.

**It ships in one release**, with #499, #425, #522, #515, #324, #518, #516, #517, #520, #523 and #524 in it, and the skills keep describing today's sign-off until then. Two were planned, the sweep and the size after the rest, so the report could tell what each half does. A project then upgrades twice, and one upgrade was worth more. #515 and #324 go together, because a cap on rounds with break-it still last would leave break-it's fixes unreviewed.

## Options weighed

- **Keep every gate and make each cheaper**, with smaller models or shorter briefs. The cost is in how often they run, not in one run.
- **End the loop when a round finds nothing serious.** The sign-off has no severity, and a judge asked for problems finds some, so the loop might still not end.
- **Limit the second round to the fix's own lines.** It would miss what a fix breaks elsewhere.
- **Drop the adversary.** It found nothing in the sign-off measured here, but one finding led to 5 fixes in another, and one run costs about a minute.
- **Run the resolutions pass once, after the last fix.** This was the first version of this decision. It rested on a count that took the pass for bookkeeping. It had caught a defective fix behind a proven red, which a single late run would have found only at the very end.
- **Keep asking, but with every question in one message.** It would save the least: one unanswered message still stops everything, and of the 33 answered questions that came with a recommendation, the user took it in 28.
- **Hand over at most seven survivors for each file, as Google does.** That limit spares people from too many mutants at once, and the triager is an agent. The waste was in the 14 repeated sweeps. The first one gave 26 fixes for 62 rows, and a cap of seven would have held back at least 8 of its 24 lines with a real gap.
- **Let the agent judge whether a change is small.** The author of a change is the wrong one to say it needs less checking.

## Consequences

- **About one decision in seven may be overturned.** In the measured sign-off the user overruled or changed 5 of 33 recommendations. One they took rested on a wrong fact, which the resolutions pass caught, so that pass judges the decisions too.
- **An overturned decision costs more at the end than a question would have at the start.** Later work may rest on it. A commit for each decision makes it easier to undo, not free.
- **Some real bugs will ship unfound.** What only a third round would raise is in no log. Rounds 3 to 10 led to 7 code review fixes, 2 of them regressions from earlier fixes that round two hadn't caught. Settled states, break-it in the first batch and the design document check should bring some of them forward. How many can't be told before it is measured.
- **A small change is checked by fewer agents.** It skips simplify, the adversary, the mutation sweep, break-it, and the design, ADR, security and language reviews. One fix of 36 lines in the measured sign-off had 3 real gaps that only the sweep found. No whole small change was measured, so the limit of 100 lines rests on Google's guidance, which is about what a reviewer can take in, not about skipping checks. The risk list is what keeps a dangerous one-line change out.
- **Judging before the sweep means the first round reads tests the sweep may add to.** The second round covers those.
- **The adversary's second run is given up.** It found something in two of the three other sign-offs. The second round's other judges read the same fixes.
- **One survivor for each line can hide a real gap** behind an equivalent mutant on the same line. 4 of the first sweep's 24 lines with a real gap had both.
- **The limits rest mostly on one measured sign-off.** After five more sign-offs, compare the rework report with the table above, and change the limits if they cost too much. Bugs filed after a merge are the sign that they catch too little: the same comparison counts them, and names the gate that should have caught each.
- **Running the conformance auditor and the retro once per release rests on their cost alone** (17 minutes here). What they found wasn't counted.
- **Judges whose brief or text changes are recalibrated** ([ADR 0050](0050-the-judging-agents-are-calibrated-on-seeded-defects-and-clean-changes-with-catch-and-clean-pass-rates-apart.md)).

## Amended: what a fix sends back to the break-it tester

In a later sign-off, eight break-it testers ran. Seven reported the same finding, which a decision had already settled, and six were told to drive it again, while the fixes since only changed column widths. Each also had the whole diff, and derived new charters from it.

- **A charter's fail is carried once it is settled**, as a pass is: by a logged decision, or by the user's ruling, quoted from the issue. The script refuses one that nothing settles, and still has every failed criterion and blocked result walked again. The verdict auditor judges whether the decision covers that failure and whether a change since reaches it, and the pack still needs a row for it.
- **From the third tester on, the diff is what changed since the tester before.** The first two have the whole change, blind, as before. The later ones drive what they are told to drive again and the claims, and derive new charters from that diff alone. They get the user's rulings and none of the sign-off's own decisions, which the resolutions pass may still reject.

Skipping steps for a fix that only touches styling was weighed too. In that sign-off the styling fixes were the ones that broke things.

**What it may miss.** The seventh tester there was the first to report two cases: a date read back as another year, found by driving a settled charter again, and an upgrade that could delete a real row, found from the whole diff. Under this change neither would have been found. Neither changed code, but each took a decision of its own, and the user had to rule on one. Against that, each tester beyond the second took about ten minutes, mostly to repeat what the first two did.

## Amended: a closing code review

No code reviewer read a fix made after the second round. In one sign-off the central rule of the change was rewritten after it in several commits, two of them wrong, and only a later break-it tester found that (#571).

- **After its two rounds the code reviewer runs once more** when the branch changed a source file since the second. It reads what changed since, and it is no third round: what it finds is settled as any late finding, and nothing after it is reviewed.
- **The last lint names what changed after the last code review**, and the PR names it too, which the conformance script checks.

**What it costs.** A code review took 3 to 5 minutes in the measured sign-offs, and the resolutions pass waits for it. Other judges get no closing run: later rounds find less, and this one reads only lines nobody has read as code.

## Amended: a file's fixes end

The two rounds don't cap checks, walks and break-it testers after a fix. Since #545 the check asks for a root cause at a source file's third change, and took any. In a sign-off of about 350 changed lines, one file changed ten times, about an hour a time, each with a new root cause. At least three of those fixes repaired a fault the one before had brought in. The agent left cases to an issue, and the resolutions pass sent two back for a fix, one because it broke a criterion (#569).

- **A file is at its limit once the check passed on four changes of it** since the first judge's brief. A refused check and the repair of a failed build count for nothing.
- **After that a root cause lets no change through.** The file goes back to a version that passed, or a logged decision says which ordinary case is broken, once for each file, or the user has ruled that the fixing goes on.
- **What is still found there goes to a follow-up issue.** This is an exception to 7, on the user's words: for a rare case in such a file, the agent may leave an acceptance criterion unmet. The decision names the criterion and the issue, the resolutions pass judges whether the case is rare, and the PR names the criterion. A second ordinary case goes to the user.

Weighed and not taken: waiting for the user wherever a criterion is left unmet, which is safer for the criteria and can take hours, and letting later break-it testers derive no new charters, since a change that gets through is new code.

**What it may miss.** Real improvements wait for the follow-up issue: in that sign-off's own random tests, wrongly refused files of one rare kind went from 2,762 to 0 of 240,000 in the changes after the sixth. The limit can be got round by moving a fix into another file, or by ending the sign-off and starting another, and a file may go back and forth between versions that passed. The event log shows each.

## Amended: it may ask for a missing issue, before it begins

A change that no issue describes was judged against no criteria, though what the user wanted was in their own words in the session (#295). The ledger came back SKIPPED, and the issue was filed in the middle of the sign-off or not at all.

- **The plan says so and offers to file one**, when the branch names no issue, none was given with `--issue`, and the change touches source of a stack a user sees, which its pack marks `userFacing`. The issue holds the user's words and only the criteria those ask for, and is filed on their yes.
- **It is asked once, before any gate runs**, when nothing waits on the answer yet. The question hook lets these words through until then and refuses them after, so 7 holds for the rest of the run.
- **A no, a run with nobody there, and a change no user sees go on as before**, with a SKIPPED ledger that the report names.

## Amended: the user marks which criteria matter most

A long change to how something looks got every gate, and a short one to how data is stored could get the small sign-off: the size came from the lines and the files alone (#675). What a fault costs the user is in neither. Testing by risk puts the effort where a failure is likely and costs much ([Risk-based testing](https://en.wikipedia.org/wiki/Risk-based_testing)), and a gated review of agents' code can scale its checks by the change's risk ([AWS](https://aws.amazon.com/blogs/devops/building-a-gated-review-pipeline-for-ai-coding-agents-on-aws/), read in summary only).

- **A criterion can start with `[important]` or `[low]`.** One with neither is normal. The agent recommends the marks before the build, with a reason, and the user confirms them with the states and choices.
- **One important criterion makes any change full.**
- **When every criterion the user gave is low, the limits on lines and stacks don't count.** Everything else that makes a change full does, and the changed lines are then read for the risk list at any size.
- **A low mark nobody confirmed, or on a criterion the agent added, counts as normal.** The agent may add checks and never drop them.
- **The marks are shown** in the plan, the report and the PR, so a missing or mistyped one is seen. A word close to a level in its place, such as `[critical]`, stops the preflight.

This goes against three things said above, and they still hold where nothing is marked:

- *100 lines is what a reviewer can take in.* A long all-low change is over that, and the code review and the ledger still read all of it. What they miss there is, by the user's own word, seen at once and easily put right.
- *The agent can't choose the small sign-off.* It still can't. The user chooses, before there is code to defend, and a mark changed later can only make a small sign-off full.
- *Skipping steps for a fix that only touches styling was declined*, since those fixes broke things. That was the agent's guess about a fix, in a change that also held behaviour that mattered. Here every criterion of the change is low, and the risk list still counts.

**What it may miss.** A change marked low can break something no criterion names. The code review, the ledger and the walk still run, and the adversary, the break-it tester and the sweep don't. An issue that holds one normal criterion gets nothing from its low marks here, so the agent recommends splitting it.

## Amended: a low criterion gets fewer checks, and an important one a charter

The size decides which gates run, and every criterion still got the same from each (#676).

- **The break-it tester aims at least one charter at what is behind each important criterion**, or says why none can be driven. A low one needs none.
- **A finding on behaviour that only low criteria name, and that breaks no ordinary use, is filed and not fixed.** All of one sign-off's go in one issue. The resolutions pass judges each, and a rejected one is fixed. What concerns security or lost data, code another criterion uses, or behaviour no criterion names is fixed or justified as before.
- **Fixes to low criteria alone start no second round.** The closing code review comes after the first round instead.
- **One tested behaviour is enough for a low criterion** ([ADR 0049](0049-the-ledgers-met-test-rows-are-proved-by-a-recorded-red-not-by-reading-the-test.md)).

Leaving a finding unfixed, and skipping the second round after a fix that only touches styling, were both declined above. Three things differ. The user marked the criterion, before the build, so it isn't the agent's guess about its own fix. The closing code review still reads every fix. And what a fix touches is walked again.

**What it may miss.** What a fix to a low criterion breaks elsewhere is left to that one review and the walk. Whether every fix was to low criteria alone is the conductor's judgement, and no script holds it. The report and the PR name what was left, so the user can see where the marks cost something.
