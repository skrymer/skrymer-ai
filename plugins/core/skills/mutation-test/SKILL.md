---
name: mutation-test
description: Runs mutation testing over the fast test suites of each stack a change touches, scoped to the source the branch changed, then has a fresh triager agent give every surviving mutant its verdict and writes the missing tests. Use as the mutation gate of feature-sign-off, or when the user asks to mutation-test a change, run Stryker or pitest, measure a mutation score, or check whether the tests would actually catch a bug.
---

# Mutation test

Coverage says a line ran. Mutation testing asks whether any test would have **noticed it
change**. The engine rewrites the source one mutant at a time and re-runs the tests that cover
it. A mutant that survives is a line no assertion pins.

Each pack brings its stack's engine: pitest for `kotlin-spring`, StrykerJS for `react`. The
**sweep script** does the scoping, running and survivor extraction:
`node <base>/../../scripts/mutation.mjs`, where `<base>` is this skill's base directory. Run it
from the project root. Never retype its steps as shell. A shell variable that didn't survive
between tool calls once gave a silent zero-scope run that passed the gate.

**Out of scope for every engine:** browser and container layers (Playwright, Testcontainers),
which are far too slow to re-run per mutant, and anything no engine reaches, such as hook
scripts. Sweep those by hand. List one named mutant per changed behaviour, not per changed line:
each regex alternative, each joined part of a string, each cap or ordering a comment claims.
Apply each as an exact string replacement to a scratch copy, which
`node <base>/../../scripts/scratch-copy.mjs` makes and prints the path of, and run the tests there. A mutant
killed by a test that fakes an external tool proves nothing unless the fake has the real tool's
process structure.

## Workflow

1. **Plan.** Run `node <script>` and show its output. It fetches origin, measures the branch from
   its merge base with origin's default branch (committed and uncommitted, untracked included),
   and prints for each stack the files in scope, its run command and its engine notes. It also
   prints a SKIP for each stack with nothing in scope.
   - **SKIP** is a result. Report it with the change count it names.
   - **STOP** means the branch holds no change or has no base. That is not a skip: nothing
     was measured. Report it and stop.
   - Each in-scope stack's **engine notes** hold that engine's blind spots. The triager reads
     them, and so do you before writing a test.
   - A test file the diff deletes takes its subject's spec with it, and the scope doesn't
     see that. Read the deleted test's imports (`git show <base>:<file>`) and sweep the sources
     it rendered as well, by hand with the engine notes' single-file command.

   Done when: every stack is either in scope or reported as SKIP, or the plan stopped.

2. **Sweep each stack, one at a time.** Run the `run:` line the plan printed, in the background.
   A sweep takes minutes. **Never run two sweeps at once.** Each fits in memory alone and not
   together, and the script caps each one in a systemd scope so a runaway fails alone instead
   of taking the session with it. The script stamps HEAD and `git status` into the log and prints
   killed against total. The survivors file holds the mutants to judge, one for each line the branch
   changed: `file:line<TAB>mutator → replacement<TAB>status`. The output says how many it held back.
   A sweep that fails (empty scope, no report, zero mutants) measured nothing. Fix the cause and
   re-run. Never report it as a pass.

   Done when: each in-scope stack's sweep printed its counts and survivors path.

   Either sweep names each file where no mutant ran as NOT MEASURED, with the reason. That is no
   pass: read the file, and report it as holding nothing to mutate or test its logic by hand. It
   stays due until the next re-sweep finds the same. Mutants that crashed point at the test setup, so
   look there first. Where a mutant itself breaks the code, no setup clears it: test the logic by hand,
   say so in the report, and don't sweep the file again for it.

3. **Hand every survivors file to the triager.** The deliverable is a verdict on each survivor,
   not a score, and the author doesn't give it. Spawn the **mutant triager**
   (`subagent_type: core:mutant-triager`) fresh, in the background, with the brief the brief
   renderer prints, every slot filled with a path, never with a verdict you lean towards. From
   the project root:

   ```
   node <base>/../../scripts/brief.mjs mutant-triager --label <stack> --commit <the HEAD its log records> [--issue <the issue's saved text>] \
     --slot survivors=<path> --slot report=<path> --slot log=<path> --slot notes=<path> \
     --slot standing=<the known survivors file | none, as the next command prints it> \
     --slot "issue=<gh issue view N; gh issue view N --comments | the local issue file | none>"
   ```

   `node <base>/../../scripts/known-survivors.mjs standing <survivors file>` prints that slot: the path
   of the known survivors file (`docs/known-survivors/<root>.md`, `web.md` for `web`), whose verdicts
   earlier sign-offs left standing, or `none`. It drops the rows whose code changed, and that edit is
   committed with the change. Never write a row by hand. A person overturns a verdict by deleting its row.

   The label is the stack as its survivors file is named (`react-web` for
   `react-web.survivors.tsv`). The renderer fills the repo, the base and the commit. Send its
   output as the triager's prompt **exactly as printed**: never retyped, trimmed or added to.
   The sign-off's transcript check (`transcript.mjs check <transcript> mutant-triager --label
   <stack>`) compares the brief the triager was sent with the one rendered, byte for byte.

   In a sign-off whose plan lists criteria marked low, first run
   `node <base>/../../scripts/low-survivors.mjs <survivors file> --ledger <the newest acceptance ledger's transcript> --label <its brief's name> --issue <the issue's saved text>`.
   It takes out the survivors on lines that only an untested part of a low criterion stands on, and prints them for the
   sign-off's follow-up issue.

   One triager per stack, each with its own survivors file. A stack with no survivors needs
   none. The five verdicts, their rules of evidence and the row format are in its definition. The
   issue is the one the change delivers, as the sign-off or the user names it or the branch name
   carries it. It takes `none` only when there is no issue at all, because its acceptance
   criteria, with the domain rules and the design doc, decide whether a styling survivor means
   anything.

   Done when: every triager has returned, with one row per line of its survivors file. A missing
   or extra row, or an UNSURE, goes back to it with what to settle.

4. **Write the missing tests.** For each real-gap row, write the test red-green (`core:tdd`),
   under the TDD gate. Show the red on a **mutant copy**, because the source is already correct
   and the gate refuses an in-place mutant. Check which test kills the mutant: a kill by an
   unrelated test can come from state leaked between tests. Never raise a threshold or narrow
   the scope to make a survivor go away. A **presentation-only** row gets no test: its evidence
   is the search that found nothing giving the styling meaning, and a test pinning a class or a
   colour value to kill it would pin presentation, not a feature. A row whose search you doubt
   goes back to the triager, not into a test.

   Done when: each real gap has a test that kills its mutant, and each presentation-only row
   cites where its triager looked.

5. **Re-sweep after a fix.** A later fix on lines a sweep covered re-runs the plan with
   `--re-sweep`, and the `run:` lines it prints, which sweep only the files changed since the last
   sweep and hand over only the lines changed since. When a fix removed or weakened a test, sweep in full instead, without `--re-sweep`: the
   test may have stopped killing mutants in files the fix never touched. Either way the log and
   survivors file get a name of their own (`react-web-2`, `-3`). The survivors go to a fresh
   triager in the same way, its brief rendered with that name as its `--label`. A verdict on a
   changed line no longer stands.

6. **Report** per stack: killed against total (not just a percentage), the survivors file's
   path, how many mutants were held back, and the triager's rows as it returned them:
   `| file:line | mutator → replacement | verdict | evidence |`, with the test you wrote named
   on each real-gap row. The row count equals the survivors file's line count. In a sign-off's pack,
   the rows follow the survivors file's order and each finding names its `file:line` as written there.
   The resolution of a survivor that needs no test starts with its verdict, `Equivalent: <evidence>`,
   so the sign-off's close can keep it as a known survivor.

## Related

`core:mutant-triager` (the verdicts) · `core:tdd` (writing the missing test) ·
`core:feature-sign-off` (runs this as its mutation gate) ·
each pack's playbook and engine notes.
