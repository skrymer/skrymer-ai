---
name: sign-off-judging
description: Gates 2 to 5 of core:feature-sign-off, which invokes it in every sign-off once simplify is done: the test weakening check, the one batch that judges one commit (code-review, design-review, security, check-adrs, language, the diagram auditor, the adversary, the acceptance ledger, verify's walk and the break-it tester), the ledger's proof, the fixes, when the mutation gate runs, the second round, and the resolutions pass. Use only inside a running sign-off, when it reaches the batch or the resolutions pass; never for a standalone code review.
user-invocable: false
---

# Sign-off judging

Gates 2 to 5 of [`/core:feature-sign-off`](../feature-sign-off/SKILL.md), which invokes this
skill in every sign-off once its simplify gate is done and keeps every rule it states, its run
log and its fix-or-justify included. Run the scripts from the project root, where `<scripts>` is
`<base>/../../scripts`, core's scripts directory, and `<base>` is this skill's base directory.
**Render every brief** with `node <scripts>/brief.mjs` and send its output exactly as printed,
never retyped or added to
([../feature-sign-off/references/briefs.md](../feature-sign-off/references/briefs.md)).

## The gates

For a change the plan sized as small, run only what
[../feature-sign-off/references/small-change.md](../feature-sign-off/references/small-change.md) keeps.

2. **One batch judges one commit: code-review, design-review, security, check-adrs, language and verify.**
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
   message**, all in the background, every brief rendered with `--issue <file>`, the issue's saved text, whose rulings it carries, and pointing at that commit (`git diff <base> <commit>`, `git show <commit>:<path>`), never at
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
   - the **adversary** (`core:adversary`), unless the change is small, and only in this batch;
   - the **acceptance ledger** (`core:acceptance-ledger`), always, including a change with no
     issue or an issue with no criteria, which comes back SKIPPED. A SKIPPED ledger is a result.
     Writing criteria yourself never is.

   They are all read-and-report, so they run side by side. **As soon as the ledger returns, launch the verify
   walker** on the same commit, when the plan names a stack for it, as gate 4 of the sign-off's skill says. Its brief has five
   slots and no `files`: `what`, `issue`, `stacks`, `walk=all`, and `values`, each value the ledger's `MET (probe: …)` rows name.
   Its report holds `result check`'s output, so don't run that again for this walk. The break-it tester goes after it, since the two take turns on the running app.

   **Check each judge's transcript as it returns**, and the mutant triager's if one ran:
   `node <scripts>/transcript.mjs check <transcript> <agent> [--label <name>]`. It rejects a missing
   transcript, a fork, an agent not launched as its core definition, one that never handed back, and a
   brief that differs from the one rendered for it, showing the diff. Render a rejected agent again
   **under the label it had** and launch it as its definition: it gets the same commit, and that is no new round.
   An agent a judge spawned inside its own run is no source: it gets no row, check or report of its own, since what it
   found is in that judge's hand-back.

   **Edit nothing until every judge has returned, the walk is recorded and the tester is done**, so
   all of them judged one commit and every finding is in before the first fix. Then write every
   finding into the pack file, a nit, a walk's fail and a charter's fail included, one row per
   remedy with its resolution cell empty. A charter's fail is the `break-it-tester`'s, as is a rule it
   reports as having no random test, and a walk's fail, or a criterion it left `blocked`, is the `verify-walker`'s. Nothing that runs later holds the rows back.
   **Then lint the pack once, before the first fix** (gate 5 has the command). It fails on the empty cells, which is
   expected here, and copies the pack to the git dir, since a restart can clear the scratchpad. After one, lint the
   pack at its old path: it says how to put the copy back.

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
     fails for it, as Gradle's `--tests` does, or one that tests of two runners share, which takes
     its runner first), or the report itself is
     wrong (a MET in none of its forms, an id two rows share, a block that won't read). That is
     the ledger's error to correct, never a pass, and never yours to correct by editing its
     report. Each of the first ledger's LEDGER rows that is a MET (test) row reads
     `LEDGER → acceptance-ledger-2` under Ledger. The second round's ledger is that re-run, and the first
     resolutions pass leaves the row to a later one. With no second round, or where the lint asks for it
     because the report won't read, re-run the ledger now with the next `--label`. Either way, list the
     re-run under Sources and prove its rows.
     Once the second round has been judged, whatever its ledger's label, no ledger runs again: row it
     under Resolutions as that ledger's finding, its test proved by a name the runner takes and a mutation
     that applies, for its `FIXED` cell, and its Ledger cell `MISSING → <that row's id>`.
   - `STOP`: the run proved nothing. Fix what it names and prove again. For a test no configured
     runner runs, that is its runner under `testRunners` in the project config.

   **Acting on what the judging message returned:**

   - **A decision, which you take, log and go on from**
     ([../feature-sign-off/references/decisions.md](../feature-sign-off/references/decisions.md)): an
     UNSOUND ledger row, a break-it charter failure no AC defines, an
     adversary attack the repo's recorded decisions can't answer, a check-adrs FAIL (the code fix, since
     only the user's words amend the doc), a fix that needs work the PRD's Out of Scope defers or that a
     later issue owns (leave it to that issue, and cite it, unless the diff makes a harm worse), and
     anything an agent marks as the user's call.
   - **Everything else is fix-or-justify** (in the sign-off's skill), the diagram auditor's STALE and MISSING rows
     included. **The one exception is a finding on criteria the user marked low that breaks no ordinary use**: it is filed, as
     [../feature-sign-off/references/decisions.md](../feature-sign-off/references/decisions.md) says. A diagram fix passes the render check before it lands:
     `node <scripts>/mermaid-check.mjs <doc>`. Batch a gate's fixes, then run the touched
     tests once.
   - **Then mutation, once**, when the plan has it, as the sign-off's gate 3 says: after the batch's
     fixes, so its tests are reviewed with them.
   - **Then the second round, and there is no third.** Commit, run
     `node <scripts>/sign-off.mjs check`, and re-run with `--label 2` (`3` for a ledger re-run before) each judge whose findings led
     to a fix or whose subject a fix touched: a code change or a new test for the code reviewer, a constraint
     check-adrs cited, a criterion the ledger judged. The round's resolutions pass (gate 5) reads the
     same commit and edits nothing either, so launch it in the same message. Each brief names the
     commits since the first round, and its judge may read everything. What the round finds is fixed
     red-first, justified or decided and logged, and
     isn't judged again except by the resolutions pass and the closing code review: `brief.mjs` refuses a third round. The adversary
     isn't re-run. A decision that settles how a criterion is met goes into the issue as
     [../feature-sign-off/references/decisions.md](../feature-sign-off/references/decisions.md) says.
     Where neither the first round nor mutation changed anything, a tests-only commit included, no second is needed.
     Nor is it where every fix was to behaviour only low criteria name, in code no other criterion uses: run the closing review instead.
   - **The closing code review, once.** When a source file changed since the code reviewer's second round, no code
     reviewer has read it. Commit, check, and render `brief.mjs code-reviewer --label 3`, which holds what changed
     since. The next resolutions brief is refused until then. Row what it finds and settle it as any late
     finding. What changes after it is only named, in the report and the PR. After one round whose fixes were to low criteria
     alone, it is `brief.mjs code-reviewer --label 2 --closing`, and the walk below still covers what they touch.
   - **A file is at its limit once the check passed on four changes of it since the first brief.** From then on, leave what is
     found and would change that file to a follow-up issue, filed and logged as
     [../feature-sign-off/references/decisions.md](../feature-sign-off/references/decisions.md) says, unless an ordinary
     case is broken. The check refuses a fifth change without a decision that says which, and takes one for each file.
   - **After the last fix, walk again what the fixes reach**, on the commit as it ships, as gate 4 says. It isn't a round.
   - **A fix to code the mutation gate swept is swept again**, for the lines the fix
     changed (`core:mutation-test`, step 5), at any later point in the run. A verdict on a changed line no longer stands.

5. **The resolutions pass: does anything approve its own fix?** Runs whatever is selected, after each round's
   fixes, which makes two passes. A later one runs only for the rows below. The first pass runs beside the second round, on the same commit, so add the
   second round's rows once it has returned. Where neither the first round nor mutation changed anything, only this one runs. The last pass runs after the last decision and the last
   walk. Commit, run
   `node <scripts>/sign-off.mjs check`, re-run the test weakening check on that commit with `--label 2` (`3` and
   on for a later pass), and row every line of its findings file under its own source,
   `test-weakening-2`, so a fix that weakened a test is caught too. A finding the pack already
   justified carries the same cell again. Then **lint the pack** before anything reads it:
   `node <scripts>/pack-lint.mjs <pack> --issue <file>`, the file holding the issue's text (the
   local issue file, or `gh issue view <n>; gh issue view <n> --comments` saved to the scratchpad, the file every brief's `--issue` took). It checks the
   pack's bookkeeping and that each cell's evidence exists and proves what the cell says, and
   names each problem with what to do. Fix the pack, never the evidence, and lint it again.
   Then check every judge the pack lists at once, `node <scripts>/transcript.mjs check --pack <pack>`, and act on each it
   rejects as in gate 2.
   Then save each agent's report (`node <scripts>/transcript.mjs <transcript> > <scratch>/report-<agent>[-<label>].txt`)
   and spawn the **resolutions** agent (`core:resolutions`) with the pack, the commit as it
   ships, every report, and the saved output of every run the pack cites. Its brief renders only
   on a pack that lints clean, so pass `brief.mjs` the same `--issue <file>`, and only when the
   check passed on the code of that commit.
   It judges each fix and each dismissal against the transcripts, checks the pack is faithful, and
   checks the mandatory agents ran. List each pass under Sources by its brief's name (`resolutions`,
   `resolutions-2`), with the number of rows it rejected. Fix a rejected row, then have the pass check it again, with
   the next `--label` and `--slot rows=<ids>` (`all` for a full pass): the rejected rows, and every row added or changed since
   the last pass, the Ledger's `MET` rows too, as when the fix brought a fresh break-it tester or ledger, and no other row. It ends when a pass rejects nothing
   and no row is left that none judged: the last lint fails on one. It is not a second code review: it hunts nothing.
