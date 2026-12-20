---
name: sign-off-judging
description: Gates 3 and 4 of core:feature-sign-off, which invokes it once mutation is done: the test weakening check, the judging message (code-review, design-review, security, check-adrs, language, the diagram auditor, the adversary and the acceptance ledger), the ledger's proof, acting on what the judges returned, fix-or-justify for every finding, and the resolutions pass. Use only inside a running sign-off, when it reaches the judging message or a finding to fix or justify; never for a standalone code review.
user-invocable: false
---

# Sign-off judging

Gates 3 and 4 of [`/core:feature-sign-off`](../feature-sign-off/SKILL.md), which invokes this
skill once its mutation gate is done and keeps every rule it states. Its run log, its scripts
(`<scripts>` is `<base>/../../scripts`, where `<base>` is this skill's base directory) and its
brief rules hold here too. Fix-or-justify, below, governs every finding of the run, verify's
included.

## The gates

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
     failure no AC defines (the sign-off's gate 5, verify), an adversary attack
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
