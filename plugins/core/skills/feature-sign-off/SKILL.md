---
name: feature-sign-off
description: The sign-off a functionally complete change passes before it is committed and pushed. Runs the gates the project config selects (simplify, mutation, code-review, design-review, security, check-adrs, language, verify, with a break-it tester after the walk-through) in core's fixed order, with a test weakening check, an adversary, an acceptance ledger, a resolutions pass and a conformance check in every run, and a retro once per skrymer-ai release, each judgement in a fresh read-only agent. Fixes or justifies everything they find, then commits, pushes and routes the lessons. Use when a change is done and the user says "sign off", "ready to commit", "ready to push", "wrap up this feature", "run the gates", or before opening a PR.
---

# Feature sign-off

The gate a change passes once it is functionally complete, before it is committed and pushed. It
bundles the checks the project selected into one ordered pass, so nothing ships unverified,
untested, unreviewed, short of what the issue asked for, or out of step with the recorded
decisions. Each gate is a real skill or agent. This skill conducts them and acts on what they find.

It is the exit gate, not a substitute for red-green TDD while building. Run `/core:handoff`
first, so a long run can resume in a fresh session.

**Core owns the order, the project owns the selection.** The project config's `signOff.gates`
picks which gates run. Without it, every gate whose engine an enabled pack provides runs.
**Verify is the exception**: with a web stack, it runs in every sign-off whether it is listed or
not, since a web app's acceptance criteria are walked in a browser (ADR 0016). The **fixed core** runs whatever is selected: the test weakening
check, the adversary, the acceptance ledger, the resolutions pass and the conformance check. Its
auditor and the retro run in the first full sign-off after a project takes a new skrymer-ai release,
and when the user asks (`sign-off.mjs --audit`); the plan says whether they are due. A gate not selected is reported as not selected, never as
passed.

**The plan sizes the change.** When it says `size: small`, follow
[references/small-change.md](references/small-change.md) for what runs.

**Every judgement runs in a fresh, read-only agent**, spawned by its core definition
(`subagent_type: core:<name>`) with a brief that holds only that run's slots. Never judge through
a fork of this conversation, and never judge your own fix.
The agents' contracts are in their definitions. **Render every brief** with the brief renderer
and send its output exactly as printed, never retyped or added to
([references/briefs.md](references/briefs.md)).

Scripts do the bookkeeping, from the project root, where `<scripts>` is `<base>/../../scripts`
and `<base>` is this skill's base directory: `sign-off.mjs` (the plan and the check),
`preflight.mjs` (what the gates need, before anything runs), `test-weakening.mjs` (the existing
tests the branch weakened), `brief.mjs` (each brief), `transcript.mjs` (what each agent was sent and returned),
`red-proof.mjs` (the red that pins a fix), `pack-lint.mjs` (the pack's bookkeeping, and its copy that outlives a restart),
`decisions.mjs` (the decisions issue), `design-findings.mjs` (the design findings logs), `rework.mjs` (rework across issues) and
`report.mjs` (a lesson filed upstream). Never
retype their steps as shell.

**A turn never ends between two steps with nothing running.** After a gate, or a detour the user
asked for, go on with the next step without asking. A hook refuses a turn that would leave the
sign-off idle, and its message says how to pause when the user said to or only they can unblock it,
and how to record a sign-off that was given up.

## Before any agent

0. **Preflight.** First of all, before the plan, run
   `node <scripts>/preflight.mjs --sign-off`, adding each issue the change delivers, and `--base <ref>` when the user named a base. An issue filed as
   a file in the repo is `--issue <path>`, also when it has a number; one on the tracker's site is
   `--issue <n>`. It checks what the gates the plan selects need
   on this machine and in this repo, and installs nothing (ADR 0042). A **STOP** ends the sign-off
   here, before any build or agent: relay each line it printed, with its fix, and stop. Never
   work around a line, skip the gate it names, or spawn an agent to look into it. A **warning**
   stops nothing: show it, go on without asking, and put it in the report. Never write the criteria
   it misses yourself.
1. **Plan.** Run `sign-off.mjs`, with preflight's `--base` and each `--issue`, and show its output. When it says
   `no issue`, settle that now, before any gate, by [references/no-issue.md](references/no-issue.md). A
   **STOP** (a config error, no change on the branch) ends the sign-off before it starts. Report
   it as printed.
2. **Build.** When the plan prints a `run:` line under its check, run it in the background. It
   runs each touched stack's `check` command (the full build and tests) in its root. When the
   plan names no check to run, say so in the report and go on. A FAILED stack stops the sign-off before any
   agent is spawned: fix it and re-run. No judge's brief renders until the check passed.
   Once a judge was briefed, it stops at a source file's third change for its root cause, and from the fifth leaves the rest to an issue.
3. **Start the run log.** Keep, for the rest of the run: every agent's transcript path
   (`output_file`), recorded as you spawn it; one diff file per gate, written to the scratchpad
   (`git diff <base> <commit> > diff-<gate>.patch`), never one file rewritten as fixes land; and
   the **resolutions pack**, a Markdown file with two tables. Under `## Sources`,
   `| agent | transcript | findings |`: one row per agent you launched, named as its brief
   is, with the count it returned (0 included), or `survivors <path>` for a mutant triager, and one for the test weakening
   check, its saved output in the transcript column and `weakened <path>`, its findings file, and one for each resolutions pass. A gate's re-run after fixes is
   always rendered with the next `--label`, so its brief and its row read `<gate>-N` and the
   retro can count rounds; a rejected agent is rendered again under the label it had, which is no new round. A judge gets two rounds, a
   round being a commit it is briefed on. Under `## Resolutions`,
   `| id | agent | finding | remedy | resolution | class | step |`: one row per finding and
   remedy, a finding split into several remedies sharing its id up to a dot (`CR-2.a`, `CR-2.b`).
   The class is what the fix changes and the step is the earliest implementation step that could
   have caught the finding, each one word from its fixed list
   ([references/finding-classes.md](references/finding-classes.md)), picked as you row the
   finding and corrected if the fix shows otherwise. The pack lint logs them, so rework is
   counted across issues. Under
   `## Ledger`, `| ledger | id | red |`: one row per `MET (test: …)` row of each acceptance
   ledger run, as the judging message's proof in `core:sign-off-judging` records it.

## The gates, in core's order

Run only the selected ones, in this order. Act on what each surfaces before starting the next, except inside
gate 2's batch, where nothing is acted on until every judge and the walk are done.

1. **simplify: clean it up.** Run `/simplify` on the change. It edits the tree, so it runs before
   anything judges the code. Read each of its fixes against the issue's criteria first. Sweep the
   doc comments the diff adds or touches in the same pass: brief, present tense, saying what a
   thing is and any rule a reader would get wrong. No changelog prose, no issue numbers, nothing the
   signature says. Re-read a cross-reference moved to a new target: the link resolves while the
   claim goes false. Re-run the touched tests, then commit.

**Then, in every sign-off, whatever is selected: invoke `core:sign-off-judging`** with the Skill
tool and follow it whole. It holds the test weakening check, gate 2's batch (the
adversary and the acceptance ledger launch even with none of its reviewers selected), the
ledger's proof, the fixes and the second round, and gate 5. Launch no judge before it is loaded.

2. **code-review, design-review, security, check-adrs, language and verify, in one batch on one
   commit**, as `core:sign-off-judging` says.

3. **mutation: do the tests catch bugs?** Once, after the batch's findings are fixed, so its new tests
   are in the second round. Run `/core:mutation-test`, naming the issue the change
   delivers, which sweeps each stack the plan names and hands one survivor for each changed line to a
   fresh mutant triager (`core:mutant-triager`) for its verdict, judged against the issue's criteria.
   Commit the new tests after `sign-off.mjs check` passes.

4. **verify: does the shipping code work?** Runs inside gate 2's batch, on the commit the judges have.
   The **verify walker** (`core:verify-walker`) walks each stack the plan names, by the verify skill it names.
   Never walk yourself, record a result or open its screenshots. Launch it fresh for each walk, with the next `--label`. Check it
   as it returns, before you change anything in the repo: `transcript.mjs check <transcript> verify-walker [--label <n>]`.
   When it has walked, run each stack's verify skill with `--explore <issue>`: it spawns the **break-it tester**
   (`core:break-it-tester`) fresh, without the walk-through's results, to drive charters beyond
   the ACs, and `check --explore` holds every charter to a row. Before reading its charters, check it:
   `transcript.mjs check <transcript> break-it-tester [--label <n>]`, and re-run a rejected one. Rule each charter `fail` one of
   two ways. A bug in the diff is fixed red-first, like any finding. Behaviour no AC defines
   is a decision: take it, write it into the issue as an AC marked as yours, and log it
   ([references/decisions.md](references/decisions.md)).

   **After the last fix, no verdict may stand for code that changed under it.** Stamp the commit
   (`verify.mjs result head <issue>`) and run its `check --explore`, which names each criterion and
   charter walked before a change, with the files changed since. A fresh walker with `walk=stale` walks or carries
   the criteria. Of the charters, have a fresh tester drive each one a change can reach, and carry the rest
   (`verify.mjs result carry`) with why no change reaches it, a settled fail too, with its `--decision` or `--ruling`.
   Then spawn the **verdict auditor** (`core:verdict-auditor`) with the results file and the diff:
   it judges each carried reason, and names each input no walk reached. One more walker drives what it lists as
   UNCOVERED or WEAK, and walks each carry it refuses. A FAIL is fixed and walked again. The
   resolutions pass runs after this, so these fixes are in its pack too.

5. **The resolutions pass: does anything approve its own fix?** Runs whatever is selected, as
   `core:sign-off-judging` says.

## Keeping the judging independent

A fresh context is no independent position unless the brief keeps it so.

- **Describe, never defend.** A brief carries what the change does in the code's own terms, the
  commit and the command that shows it, the files to start from (with "read anything else you
  want"), and how to read the issue. Never paste the issue: the agent reads what was filed. A
  brief never carries why a decision was made, the author's defence in any voice, words that
  presume the change is right ("correctly", "the fix for"), a yardstick that pre-scores the
  findings, an example drawn from the change, or another agent's conclusion. A justification that
  must be tested goes in as a claim attributed to nobody: "It is claimed that X. Test that."
- **Name the kind, never the instance.** A brief's angle names the kind of thing to look for. An
  example from the change comes back as the agent's first finding.
- **Splits are settled blind.** When two agents reach opposing conclusions on one question, spawn
  the **blind arbiter** (`core:blind-arbiter`, rendered with `--label <row id>`) with the question and both positions, each quoted
  from its transcript, unattributed, and no diff. It judges an export of the commit the two
  positions were judged on, never the checkout: run `node <scripts>/arbiter-tree.mjs --commit <sha>`,
  then render its brief with that `--commit` and `--slot tree=<the directory it printed>`. Check
  its transcript (`transcript.mjs check <transcript> blind-arbiter --label <row id>`), which rejects
  any git command and any call outside the tree, and re-run a rejected arbiter on a fresh export.
  Remove each export once its arbiter has run, whatever the check says. Test any harm its "strongest case against"
  names before its pick lands. An override of its pick is its own pack row. A split that one
  reproducible run decides (does this rule refuse that line, does this test go red) is settled by
  the run instead: save the output, cite it in the pack, and record why no arbiter was spawned.

## Fix-or-justify

Every finding is fixed, or carries a reason it isn't, a ruling of the user or a logged decision.

- **A finding that needs a decision doesn't wait for the user.** Take the option you recommend, log it
  for their review and go on, by [references/decisions.md](references/decisions.md). Read it before you
  put any question to them, one they asked for too: it quotes the finding word for word from its agent's
  report, and says what each option ships compared with the default branch.

- **One row per remedy.** A dismissal answers every remedy its finding names. A row citing the
  user's ruling quotes their words from the issue, and an item they didn't name is a decision of its own.
- **Quote every source a dismissal cites as it stands when you write it**: the ADR, the other
  issue's scope, the precedent on the default branch. Never a handoff or a prototype.
- **A dismissal resting on behaviour that was claimed but never reproduced doesn't hold.** Stage
  the behaviour in the cheapest fake-backed test and cite its run. Only when no test can stage it
  and the plan runs a break-it tester, write the row's resolution as `CLAIM: <the claim>`, which the resolutions pass leaves open.
  The break-it tester's second run, after the fixes, takes them: `--explore` fills its `Claims` slot from the pack's `CLAIM` rows, as a claim
  attributed to nobody ("It is claimed that X. Test that."), naming the kind of behaviour, never
  the instance. Once the tester reports, each row reads
  `CLAIM: <the claim> — EX-<issue>.<n>: <the charter>`, its claim's charter as verify registered
  it, which has to be recorded as a pass (the close's `--final` lint). A fail or a
  claim left unchartered reopens the finding, and the resolutions pass runs again on those rows.
- **"Pre-existing" holds only if the harm is reachable on the default branch**, shown by a saved
  run of the same user steps there. A root cause that predates the diff, given a new consumer by
  it, is the diff's harm.
- **A harm the diff makes worse is fixed**, red-first if a test can measure it. "By design",
  "transient" or "accepted" is not a resolution for it, and neither is a tool refusing the fix.
- **"A follow-up" holds only as `DEFERRED: <issue> — <what is left to it>`**, and for
  a fix that needs deferred work, only with the user's ruling to defer it or a logged decision. A risk deferred to a later or on-device
  check is written into that issue's criteria, with the exact steps, in the same step.
- **A fix is pinned only by a test that fails when the fix is removed.** Prove it with the
  red-proof recorder, never by mutating the source in place:
  `node <scripts>/red-proof.mjs <row id> --file <path> --find <the fix> --replace <it undone> --test <name>`.
  It runs the test on a throwaway copy with the mutation applied, fails if the test still passes,
  and prints the row's resolution, `FIXED: <test> — red <log path>`, to copy whole. A fix of several parts is ablated part by part, one recorded red each,
  and a part whose removal changes nothing is deleted. A test named for a combination first shows its fixture meets each condition.
- **A weakened test is restored, or justified by the criterion that changed its behaviour.** Each
  test weakening row reads `RESTORED: <commit> — rerun <log path>`, the commit putting the test
  back as it was and the labelled re-run (`test-weakening-2.log` and on) whose findings no longer
  list it, or `JUSTIFIED: "<the criterion, quoted from the issue>" — <why>`, where the criterion,
  in the issue's words, changed the behaviour the old test pinned. "Redundant", "flaky", "covered elsewhere" or "it was
  wrong" is no justification: a test that pinned wrong behaviour is changed because a criterion
  says so, and cites it. A loosening the issue doesn't ask for is restored.
- **A design finding is fixed by a refactor, which keeps behaviour, so it has no red.** Commit the
  refactor on its own, run the touched tests, save their output, and write
  `REFACTORED: <commit> — check <log path>`. It edits no test's assertion: a refactor that needs
  one changed behaviour, and is fixed red-first like any other finding.
- **The pack copies, it does not recount.** A figure is the saved output's own summary line, whole.
  A row says withdrawn or superseded only once that edit is made.
- **Save every other red as it fails**, with `git rev-parse HEAD` and `git status --short` beside
  it. The recorder does this for the reds it runs.
- **Before a fix corrects a claim, grep its wording** across the repo, not only the file it was
  found in.

## After the gates

Invoke `core:sign-off-close` with the Skill tool now, and follow it whole: the last check, the
design findings log, the commit and push, the conformance check and the retro, in that order.
Audit or mine nothing before it is loaded; a push is refused until it is.

## Report

Emit the summary in [references/report-template.md](references/report-template.md): one line per
gate in core's order (a gate not selected, or an audit not due, says so), the agents under the step that launched them,
the check, the push, the conformance check, and the retro.

## Rules

- **Don't rubber-stamp.** A gate that found nothing is a result worth stating. A gate skipped is a
  gap: say which and why.
- **A mid-sign-off handoff passes findings and every remedy on, never verdicts.**
- Between gates, run the touched tests, not the suites. The full `check` runs before the first
  agent and before the commit.
- Why the order and the fixed core are what they are:
  [references/rationale.md](references/rationale.md).
