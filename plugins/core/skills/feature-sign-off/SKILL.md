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
   ledger run, as the judging message's proof below records it.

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
   **First, the test weakening check**, in every sign-off: commit, then run the command the plan
   prints (`node <scripts>/test-weakening.mjs`). It lists, with file:line, each existing test the
   branch deleted, renamed with its body gone, skipped (a focus elsewhere in its file, or a
   condition made unconditional, included), gave fewer assertions, loosened a matcher in, or raised
   a tolerance in, from a documented list of Vitest, Jest, Playwright, node:test, JUnit, AssertJ
   and kotest forms (ADR 0048). Add its source row, and one pack row per line of its findings
   file, the finding cell quoting the line with the test's full name, each with its resolution
   empty, before any judge launches. When language
   is selected, first run `node <scripts>/language.mjs [--epic <file>]` and keep its output whole.
   Then launch in **one
   message**, all in the background, every brief pointing at that commit (`git diff <base> <commit>`, `git show <commit>:<path>`), never at
   the working tree:
   - the **code-reviewer** (`core:code-reviewer`), when code-review is selected;
   - the **design reviewer** (`core:design-reviewer`), when design-review is selected. The
     renderer fills in core's design principles and the playbooks the changed files follow. Each
     finding quotes the principle, playbook rule or ADR it rests on;
   - the **security reviewer** (`core:security-reviewer`), when security is selected. Its
     findings are advisory and go through fix-or-justify like any other;
   - the **check-adrs** agent (`core:check-adrs`), when check-adrs is selected, briefed from
     `/core:check-adrs`'s scope script as that skill says;
   - the **language judge** (`core:language-judge`), when language is selected, with the
     language script's output. Each MISMATCH gets one ruling: a MISSING TERM goes into the
     glossary through `/core:grill-with-docs`, and a MISNAMED name is renamed to its term;
   - the **diagram auditor** (`core:diagram-auditor`), when the plan names docs for it
     (`signOff.diagrams`), with those docs;
   - the **adversary** (`core:adversary`), always;
   - the **acceptance ledger** (`core:acceptance-ledger`), always, including a change with no
     issue or an issue with no criteria, which comes back SKIPPED. A SKIPPED ledger is a result.
     Writing criteria yourself never is.

   They are all read-and-report, so they run side by side. **Edit nothing until every one has
   returned**, so each judged the code it was pointed at. Then, before any fix, write every
   finding into the pack file, a nit included, one row per remedy with its resolution cell
   empty. Nothing that runs later holds the rows back.

   **Prove the ledger's MET (test) rows** before acting on anything, since reading a test is not
   running it (ADR 0049). The ledger names, for each, the mutation that undoes the delivery, and
   the recorder runs each one against its test on a throwaway copy:
   `node <scripts>/red-proof.mjs --ledger <the ledger's transcript> --label <its name>`, where the
   name is `acceptance-ledger` or a re-run's `acceptance-ledger-N`. Where the run's shell can't
   read the transcript, pass instead a file holding the report the Agent call returned, saved
   whole. It prints one line per row:
   - `MET: <test> — red <log>`: everything after `<id>: ` is the row's `red` cell, copied
     whole, so the row reads `| acceptance-ledger | AC-1 | MET: <test> — red <log> |`. A bare
     log path fails the pack lint.
   - `MISSING`: the test stayed green with the delivery undone, so nothing pins the criterion.
     It is the ledger's finding (code a test could pin that none does): row it under
     Resolutions, its Ledger cell `MISSING → <that row's id>`, and it goes to fix-or-justify,
     never straight to commit.
   - `LEDGER`: the mutation doesn't apply, names a test that doesn't run (a name not in the form
     the ledger's brief gave for its stack, on a runner that passes with no test run or one that
     fails for it, as Gradle's `--tests` does), or the report itself is
     wrong (a MET in none of its forms, an id two rows share, a block that won't read). That is
     the ledger's error to correct, never a pass, and never yours to correct by editing its
     report. Re-run the ledger with the next `--label`, list the re-run under Sources, and prove
     its rows. Each of the first ledger's LEDGER rows that is a MET (test) row reads
     `LEDGER → acceptance-ledger-2` under Ledger.
   - `STOP`: the run proved nothing. Fix what it names and prove again.

   **Acting on what the judging message returned:**

   - **Straight to the user, stopping the sign-off:** an UNSOUND ledger row, a break-it charter
     failure no AC defines (gate 5), an adversary attack
     the repo's recorded decisions can't answer, a check-adrs FAIL (offer both the code fix and
     the same-change doc amendment), a fix that needs work the PRD's Out of Scope defers or that
     a later issue owns (the user rules whether it's done now or deferred, and only that ruling
     lets the row cite the other issue's scope or the follow-up), and anything an agent marks as the user's call. Each is a
     product decision, and no agent owns it.
   - **Everything else is fix-or-justify** (below), the diagram auditor's STALE and MISSING rows
     included. A diagram fix passes the render check before it lands:
     `node <scripts>/mermaid-check.mjs <doc>`. Batch a gate's fixes, then run the touched
     tests once.
   - **Re-check after the fixes land**, only where they touched: the constraints check-adrs cited,
     and each ledger row against the criterion's own words. A fix that now answers a different
     criterion than the one filed is UNSOUND and goes to the user. A user ruling that adds
     behaviour or settles how a criterion is met goes into the issue in the user's words, then the
     adversary and the ledger re-run on that commit.
   - **A fix on a line the mutation gate swept re-runs its sweep** over the files the fix
     touched, at any later point in the run. A verdict on a changed line no longer stands.

4. **The resolutions pass: does anything approve its own fix?** Always runs. Commit, run
   `sign-off.mjs check`, re-run the test weakening check on that commit with `--label 2` (`3` and
   on for a later pass), and row every line of its findings file under its own source,
   `test-weakening-2`, so a fix that weakened a test is caught too. A finding the pack already
   justified carries the same cell again. Then **lint the pack** before anything reads it:
   `node <scripts>/pack-lint.mjs <pack> --issue <file>`, the file holding the issue's text (the
   local issue file, or `gh issue view <n> --comments` saved to the scratchpad). It fails on an agent's finding with no row, a mutant
   triager's rows that don't match its survivors file's line count, a missing transcript, a row
   with two remedies or none, a FIXED cell that doesn't cite a recorded red, a REFACTORED cell
   on a finding that isn't a design reviewer's, a test weakening row in another form than its
   two (below), restored citing no labelled re-run that drops the test, or justified by words the
   issue doesn't state, a class or step off its list, and a ledger's MET (test) row with no recorded red under Ledger. Fix the
   pack and lint it again; a failing pack
   starts no judging. Then **check every judging agent's transcript**:
   `transcript.mjs check <transcript> <agent> [--label <name>]`. It rejects a missing
   transcript, a fork, an agent not launched as its core definition, one that never handed back,
   and a brief that differs from the one rendered for it, showing the diff. Re-run each rejected
   agent, rendered and launched as its definition, and act on what it returns before going on.
   Then save each agent's report (`transcript.mjs <transcript> > <scratch>/report-<agent>[-<label>].txt`)
   and spawn the **resolutions** agent (`core:resolutions`) with the pack, the commit as it
   ships, every report, and the saved output of every run the pack cites.
   It judges each fix and each dismissal against the transcripts, checks the pack is faithful, and
   checks the mandatory agents ran. A rejected row goes back to the gate that owns it, and that
   gate's re-run closes it. It is not a second code review: it hunts nothing.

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
   fix, then here again. **If this gate changed code, the resolutions pass runs again** on what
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

## Fix-or-justify

Every finding is fixed or carries a reason it isn't, and an unaddressed finding means the sign-off
isn't done.

- **One row per remedy.** A dismissal answers every remedy its finding names. A row citing the
  user's ruling quotes the question as asked, and an item the question didn't name is asked again.
- **Quote every source a dismissal cites as it stands when you write it**: the ADR, the other
  issue's scope, the precedent on the default branch. Never a handoff or a prototype.
- **A dismissal resting on behaviour that was claimed but never reproduced doesn't hold.** Stage
  the behaviour in the cheapest fake-backed test and cite its run. Only when no test can stage it
  and the plan runs a break-it tester, write the row's resolution as `CLAIM: <the claim>`, which the resolutions pass leaves open.
  verify's `--explore` fills the tester's `Claims` slot from the pack's `CLAIM` rows, as a claim
  attributed to nobody ("It is claimed that X. Test that."), naming the kind of behaviour, never
  the instance. Once the tester reports, each row cites its claim's charter: a pass closes the row,
  a fail or a claim left unchartered reopens the finding, and the resolutions pass runs again on
  those rows.
- **"Pre-existing" holds only if the harm is reachable on the default branch**, shown by a saved
  run of the same user steps there. A root cause that predates the diff, given a new consumer by
  it, is the diff's harm.
- **A harm the diff makes worse is fixed**, red-first if a test can measure it. "By design",
  "transient" or "accepted" is not a resolution for it, and neither is a tool refusing the fix.
- **"A follow-up" holds only with a filed issue's number**, and for a fix that needs deferred work,
  only with the user's ruling to defer it. A risk deferred to a later or on-device
  check is written into that issue's criteria, with the exact steps, in the same step.
- **A fix is pinned only by a test that fails when the fix is removed.** Prove it with the
  red-proof recorder, never by mutating the source in place:
  `node <scripts>/red-proof.mjs <row id> --file <path> --find <the fix> --replace <it undone> --test <name>`.
  It runs the test on a throwaway copy with the mutation applied, fails if the test still passes,
  and prints the row's resolution, `FIXED: <test> — red <log path>`. A FIXED cell in any other
  form fails the pack lint. A fix of several parts is ablated part by part, one recorded red each,
  and a part whose removal changes nothing is deleted. A test named for a combination first shows its fixture meets each condition.
- **A weakened test is restored, or justified by the criterion that changed its behaviour.** Each
  test weakening row reads `RESTORED: <commit> — rerun <log path>`, the commit putting the test
  back as it was and the labelled re-run (`test-weakening-2.log` and on) whose findings no longer
  list it, or `JUSTIFIED: "<the criterion, quoted from the issue>" — <why>`, where the criterion,
  in the issue's words, changed the behaviour the old test pinned. "Redundant", "flaky", "covered elsewhere" or "it was
  wrong" is no justification: a test that pinned wrong behaviour is changed because a criterion
  says so, and cites it. A loosening the issue doesn't ask for is restored. The pack lint fails
  any other cell.
- **A design finding is fixed by a refactor, which keeps behaviour, so it has no red.** Commit the
  refactor on its own, run the touched tests, save their output, and write
  `REFACTORED: <commit> — check <log path>`. It edits no test's assertion: a refactor that needs
  one changed behaviour, and is fixed red-first like any other finding. Only a design reviewer's
  row may read REFACTORED; the pack lint fails any other.
- **The pack copies, it does not recount.** A figure is the saved output's own summary line, whole.
  A row says withdrawn or superseded only once that edit is made.
- **Save every other red as it fails**, with `git rev-parse HEAD` and `git status --short` beside
  it. The recorder does this for the reds it runs.
- **Before a fix corrects a claim, grep its wording** across the repo, not only the file it was
  found in.

## After the gates

1. If any gate changed code, run `sign-off.mjs check` once more. It must pass before the commit.
2. **Log the design findings**, whether or not any gate changed code:
   `node <scripts>/design-findings.mjs <pack>` adds the pack's design findings, fixed or
   justified, to the branch's log under `docs/design-findings/`. The log goes in the commit, so a
   later sign-off's retro can see a finding recur.
3. **Commit and push** on the feature branch, grouped by concern. Open the PR if the user wants
   one, noting the gates that ran.
4. **Conformance.** Check each step of the issue's workflow instance against its own skill or
   agent text (ADR 0046). Run `transcript.mjs conform --instance --pack <pack>` and save its
   output: the sign-off's order and presence, every judge's brief and type, the required
   artifacts, and the gates on every write, each deviation with its evidence. Then spawn the
   **conformance auditor** (`core:conformance-auditor`) with that output
   (`--slot-file conformance=…`), the session ids it lists under `sessions:`, every
   transcript report, the pack and the issue, which its brief names, and save its report. It judges what the script
   can't, whether each step did its own numbered steps, musts and outputs, and tags each
   deviation, the script's and its own, `run-fault` or `rule-misfit`, with its home. Route each
   as the retro's lessons are routed below: a run-fault is a local lesson in the project home it
   names; a rule-misfit whose text is in a skrymer-ai plugin is an upstream issue, filed by the
   same steps on the user's yes, one in the project's own skill or agent is a local edit of that
   file, and one in another plugin is a local workaround in the project file it names. A deviation never blocks or undoes the push. It runs in every
   sign-off, before the summaries, so its cost is in the instance summary the retro judges.
5. **Retro.** Save two summaries and the rework report:
   - the run summary, `transcript.mjs run --pack <pack> <every transcript>`: each gate's rounds,
     each agent's usage and timing, and your own usage, read from the session transcript the
     subagents sit under, or "unavailable";
   - the instance summary, `transcript.mjs run --instance`, for the issue the branch names, read
     from the branch by the script itself: every session that worked on the issue, as core's hooks
     recorded them in its session ledger, with the tokens, time, compactions, resumes and
     subagents across them, the split by phase, the biggest costs, and the workflow event log's
     summary. A missing ledger or transcript, or a branch naming no issue, reads "unavailable",
     with why;
   - the rework report, `rework.mjs`: across every issue the repo's hooks recorded, the sign-off's
     entries and re-entries, the time in rework against the time before the first sign-off, the
     findings the pack lint logged by gate, class and step, and each class recurring across issues.

   Spawn the **retro miner** (`core:retro-miner`) with every transcript report, the pack, the
   base, the design findings logs, both summaries (`--slot-file usage=…`,
   `--slot-file instance=…`), the rework report (`--slot-file rework=…`) and the conformance auditor's report (`--slot-file audit=…`), which
   its brief names, so it proposes none of the routed deviations again. It reports the instance's three biggest
   costs in tokens and time, each with a cut or why it bought quality, and proposes lessons, each
   with evidence and the one file it belongs in, a design finding that recurs as a lint or
   architecture-test rule, and cuts in tokens or time, each tagged `project` or `workflow`, with
   its expected saving. You apply the local ones: a skill, hook, lint or architecture-test
   edit goes on its own branch and PR, never onto the feature branch, and a memory entry is
   written directly. A cut that edits a skill, agent or brief lands only with that skill's
   behaviour evals passing at the same score before and after. "Nothing worth recording" is a
   result.
   An **upstream** lesson, whose home is a skrymer-ai plugin's cached copy, is never edited there.
   It goes to skrymer-ai as an issue, one at a time (skrymer-ai ADR 0017), the miner's draft
   filed by the steps in [/core:report's "File it"](../report/SKILL.md#file-it): scrubbed through
   `report.mjs draft`, shown to the user exactly as printed, and filed with `report.mjs file` only
   on their yes. A dropped draft is not filed.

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
