---
name: feature-sign-off
description: The sign-off a functionally complete change passes before it is committed and pushed. Runs the gates the project config selects (simplify, mutation, code-review, design-review, security, check-adrs, language, verify, with a break-it tester after the walk-through) in core's fixed order, with a test weakening check, an adversary, an acceptance ledger, a resolutions pass, a conformance check and a retro in every run, each judgement in a fresh read-only agent. Fixes or justifies everything they find, then commits, pushes and routes the lessons. Use when a change is done and the user says "sign off", "ready to commit", "ready to push", "wrap up this feature", "run the gates", or before opening a PR.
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
not, since a web app's acceptance criteria are walked in a browser (ADR 0016). The plan marks
it fixed. The **fixed core** runs in every sign-off whatever is selected: the test weakening
check, the adversary, the acceptance ledger, the resolutions pass, the conformance check and the retro. A gate not selected is reported as not selected, never as
passed.

**Every judgement runs in a fresh, read-only agent**, spawned by its core definition
(`subagent_type: core:<name>`) with a brief that holds only that run's slots. Never judge through
a fork of this conversation, and never judge your own fix. The protection is the fresh context.
The agents' contracts are in their definitions. **Render every brief** with the brief renderer
and send its output exactly as printed, never retyped or added to
([references/briefs.md](references/briefs.md)).

Scripts do the bookkeeping, from the project root, where `<scripts>` is `<base>/../../scripts`
and `<base>` is this skill's base directory: `sign-off.mjs` (the plan and the check),
`preflight.mjs` (what the gates need, before anything runs), `test-weakening.mjs` (the existing
tests the branch weakened), `brief.mjs` (each brief), `transcript.mjs` (what each agent was sent and returned),
`red-proof.mjs` (the red that pins a fix), `pack-lint.mjs` (the pack's bookkeeping),
`design-findings.mjs` (the design findings logs), `rework.mjs` (rework across issues) and
`report.mjs` (a lesson filed upstream). Never
retype their steps as shell: scripts do the sign-off's bookkeeping, and agents and the user do
its judging.

## Before any agent

0. **Preflight.** First of all, before the plan, run
   `node <scripts>/preflight.mjs --sign-off`, adding `--issue <n>` when the change has an issue
   on the tracker (not for an issue given as a local file, which the tracker can't read and the
   judges read from the file) and `--base <ref>` when the user named a base. It checks what the gates the plan selects need
   on this machine and in this repo, and installs nothing (ADR 0042). A **STOP** ends the sign-off
   here, before any build or agent: relay each line it printed, with its fix, and stop. Never
   work around a line, skip the gate it names, or spawn an agent to look into it.
1. **Plan.** Run `sign-off.mjs` and show its output: the selected gates in core's order, the
   stacks each engine gate runs over, the fixed core, and the check each touched stack runs. A
   **STOP** (a config error, no change on the branch) ends the sign-off before it starts. Report
   it as printed.
2. **Build.** When the plan prints a `run:` line under its check, run it in the background. It
   runs each touched stack's `check` command (the full build and tests) in its root. When the
   plan names no check to run, say so in the report and go on. A FAILED stack stops the sign-off before any
   agent is spawned: fix it and re-run. A branch that doesn't build is not worth an agent.
3. **Start the run log.** Keep, for the rest of the run: every agent's transcript path
   (`output_file`), recorded as you spawn it; one diff file per gate, written to the scratchpad
   (`git diff <base> <commit> > diff-<gate>.patch`), never one file rewritten as fixes land; and
   the **resolutions pack**, a Markdown file with two tables. Under `## Sources`,
   `| agent | transcript | findings |`: one row per agent whose findings it carries, with the
   count it returned, or `survivors <path>` for a mutant triager, and one for the test weakening
   check, its saved output in the transcript column and `weakened <path>`, its findings file. A gate's re-run after fixes is
   always rendered with `--label 2`, `3` and on, so its brief and its row read `<gate>-N` and the
   retro can count rounds; relaunching a rejected agent reuses its brief. Under `## Resolutions`,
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

Run only the selected ones, in this order. Act on what each surfaces before starting the next.

1. **simplify: clean it up.** Run `/simplify` on the change. It edits the tree, so it runs before
   anything judges the code. Read each of its fixes against the issue's criteria first. Sweep the
   doc comments the diff adds or touches in the same pass: brief, present tense, saying what a
   thing is and any rule a reader would get wrong. No changelog prose, no issue numbers, nothing the
   signature says. Re-read a cross-reference moved to a new target: the link resolves while the
   claim goes false. Re-run the touched tests, then commit.

2. **mutation: do the tests catch bugs?** Run `/core:mutation-test`, naming the issue the change
   delivers, which sweeps each stack the plan names, scoped to what the branch changed as of
   simplify's commit, and hands every survivor to a fresh mutant triager (`core:mutant-triager`)
   for its verdict, judged against the issue's criteria. It runs here because the code is final
   after simplify, and because the tests it adds are reviewed next. Commit the new tests after
   `sign-off.mjs check` passes.

3. **code-review, design-review, security, check-adrs and language, in the judging message.**
   Invoke `core:sign-off-judging` with the Skill tool now, and follow it whole: the test weakening
   check, the judging message and its agents (the adversary and the acceptance ledger always),
   the ledger's proof, acting on what returned, and fix-or-justify, whose rules hold for every
   finding of the run from here on, verify's included. Row, fix or justify no finding before it
   is loaded.

4. **The resolutions pass: does anything approve its own fix?** Always runs, as
   `core:sign-off-judging` says.

5. **verify: does the shipping code work?** Run the verify skill of each stack the plan names
   (`/web-e2e:verify` walks a web app in a browser; `/desktop:verify` walks a desktop app in
   Electron, and replaces the browser walk of its SPA), once, last, on the code that ships, so nothing changes
   under it. **Its probe list starts with the ledger's**: every `MET (probe: …)` row is a value
   this pass owes, re-read against the code as it now ships. When the walk-through's results are
   recorded, run the same verify skill with `--explore <issue>`: it spawns the **break-it tester**
   (`core:break-it-tester`) fresh, without the walk-through's results, to drive charters beyond
   the ACs, and `check --explore` holds every charter to a row. It launches after the resolutions
   pass checked the other transcripts, so check its own before reading its charters:
   `transcript.mjs check <transcript> break-it-tester [--label <n>]`, and re-run a rejected
   tester, briefed as rendered. Rule each charter `fail` one of
   two ways. A bug in the diff is fixed red-first, like any finding. Behaviour no AC defines goes
   to the user, stopping the sign-off, and their decision is written into the issue as an AC in
   their words, the route an UNSOUND ledger row takes, before the sign-off continues. Then spawn
   the **verdict auditor** (`core:verdict-auditor`) with the results file and the diff, and drive
   what it lists as UNCOVERED or WEAK. A FAIL goes back to the gate that owns the
   fix, then here again. **If this gate changed code, the resolutions pass (gate 4) runs again** on what
   changed since it ran, each finding paired with its fix, before the commit.

## Keeping the judging independent

The fan-out buys a fresh context, not an independent position, unless the brief keeps it so.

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

## After the gates

Invoke `core:sign-off-close` with the Skill tool now, and follow it whole: the last check, the
design findings log, the commit and push, the conformance check and the retro, in that order.
Commit, push, audit or mine nothing before it is loaded.

## Report

Emit the summary in [references/report-template.md](references/report-template.md): one line per
gate in core's order (a gate not selected says so), the agents under the step that launched them,
the check, the push, the conformance check, and the retro.

## Rules

- **Don't rubber-stamp.** A gate that found nothing is a result worth stating. A gate skipped is a
  gap: say which and why.
- **A mid-sign-off handoff passes findings and every remedy on, never verdicts.**
- Between gates, run the touched tests, not the suites. The full `check` runs before the first
  agent and before the commit.
- Why the order and the fixed core are what they are:
  [references/rationale.md](references/rationale.md).
