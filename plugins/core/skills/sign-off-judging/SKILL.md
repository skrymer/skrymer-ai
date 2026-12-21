---
name: sign-off-judging
description: Gates 3 and 4 of core:feature-sign-off, which invokes it in every sign-off once mutation is done: the test weakening check, the judging message (code-review, design-review, security, check-adrs, language, the diagram auditor, the adversary and the acceptance ledger), the ledger's proof, acting on what the judges returned, and the resolutions pass. Use only inside a running sign-off, when it reaches the judging message or the resolutions pass; never for a standalone code review.
user-invocable: false
---

# Sign-off judging

Gates 3 and 4 of [`/core:feature-sign-off`](../feature-sign-off/SKILL.md), which invokes this
skill in every sign-off once its mutation gate is done and keeps every rule it states, its run
log and its fix-or-justify included. Run the scripts from the project root, where `<scripts>` is
`<base>/../../scripts`, core's scripts directory, and `<base>` is this skill's base directory.
**Render every brief** with `node <scripts>/brief.mjs` and send its output exactly as printed,
never retyped as shell or added to
([../feature-sign-off/references/briefs.md](../feature-sign-off/references/briefs.md)).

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
   - **Everything else is fix-or-justify** (in the sign-off's skill), the diagram auditor's STALE and MISSING rows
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
   `node <scripts>/sign-off.mjs check`, re-run the test weakening check on that commit with `--label 2` (`3` and
   on for a later pass), and row every line of its findings file under its own source,
   `test-weakening-2`, so a fix that weakened a test is caught too. A finding the pack already
   justified carries the same cell again. Then **lint the pack** before anything reads it:
   `node <scripts>/pack-lint.mjs <pack> --issue <file>`, the file holding the issue's text (the
   local issue file, or `gh issue view <n> --comments` saved to the scratchpad). It fails on an agent's finding with no row, a mutant
   triager's rows that don't match its survivors file's line count, a missing transcript, a row
   with two remedies or none, a FIXED cell that doesn't cite a recorded red, a REFACTORED cell
   on a finding that isn't a design reviewer's, a test weakening row in another form than its
   two (fix-or-justify's), restored citing no labelled re-run that drops the test, or justified by words the
   issue doesn't state, a class or step off its list, and a ledger's MET (test) row with no recorded red under Ledger. Fix the
   pack and lint it again; a failing pack
   starts no judging. Then **check every judging agent's transcript**:
   `node <scripts>/transcript.mjs check <transcript> <agent> [--label <name>]`. It rejects a missing
   transcript, a fork, an agent not launched as its core definition, one that never handed back,
   and a brief that differs from the one rendered for it, showing the diff. Re-run each rejected
   agent, rendered and launched as its definition, and act on what it returns before going on.
   Then save each agent's report (`node <scripts>/transcript.mjs <transcript> > <scratch>/report-<agent>[-<label>].txt`)
   and spawn the **resolutions** agent (`core:resolutions`) with the pack, the commit as it
   ships, every report, and the saved output of every run the pack cites.
   It judges each fix and each dismissal against the transcripts, checks the pack is faithful, and
   checks the mandatory agents ran. A rejected row goes back to the gate that owns it, and that
   gate's re-run closes it. It is not a second code review: it hunts nothing.
