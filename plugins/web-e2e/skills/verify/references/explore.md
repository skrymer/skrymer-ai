# Exploring: `--explore <issue>`

The walk-through checks what the issue asked for. Exploration checks what nobody asked about.
It runs after the walk-through, on the same stamped code (`check --explore` needs the AC rows
too), and a fresh **break-it tester** (`core:break-it-tester`) does it: never explore in this
conversation, and never hand it the walk-through's results, so it doesn't anchor on what
passed. `verify.mjs` is the skill's one entrypoint, as in [SKILL.md](../SKILL.md).

1. **Stamp the code**: `verify.mjs result head <issue>`. On the code the walk-through ran on it
   changes nothing. On changed code, `check` calls each earlier row stale until it is walked again or carried.
   Then **bring the stack up**, if the walk-through has taken it down: `verify.mjs stack up`.
   Note the URL it prints. When the stack or the browser stops, spawn the tester anyway, with the STOP as
   printed in the app slot: the charters come from the diff, and the tester records each one it can't
   drive as `blocked`, so the report names what stopped the exploration.
2. **Spawn the tester** (`subagent_type: core:break-it-tester`) with the brief the renderer
   prints, every slot filled. Each slot's text goes into a file of its own, written with the
   Write tool into a fresh directory under the system's temp dir, never with `echo`, `printf` or
   a heredoc: a slot holds free text, backticks and `$` among it (a STOP quotes commands), and
   the shell would run them. Then render it from the project root, each file named in single
   quotes:

   ```
   verify.mjs brief break-it-tester --issue '<issue file>' --slot-file what='<file>' --slot-file issue='<file>' \
     --slot-file stack='<file>' --slot-file verify='<file>' --slot-file app='<file>' \
     --slot-file targets='<file>' --slot-file driving='<file>' --slot-file heuristics='<file>' \
     --slot-file inputs='<file>' --slot-file claims='<file>'
   ```

   | Slot | Its file holds |
   | --- | --- |
   | `what` | One or two sentences in the code's own terms: description, never assessment |
   | `issue` | `gh issue view <n>; gh issue view <n> --comments`, or the local issue file |
   | `stack` | `the stacks entry for <root> in .claude/skrymer-ai.config.mjs` |
   | `verify` | `node <absolute path to verify.mjs>; run from the project root` |
   | `app` | The URL `stack up` printed, or a STOP as printed |
   | `targets` | Each target and its size |
   | `driving`, `heuristics`, `inputs` | The absolute path to driving.md, heuristics.md and probing.md, beside this file |
   | `claims` | Each CLAIM row of the sign-off's pack file, as "It is claimed that X. Test that.", attributed to nobody; `none`, run standalone |

   `--issue` is the issue's saved text itself (`gh issue view <n>; gh issue view <n> --comments`
   written to a file, or the local issue file), from which it gives the tester the user's rulings.
   It fills the repo, the base, the commit and the diff from the branch; in a repo with no
   origin, add `--base <ref>`, the base the user names. Send its output as the tester's prompt
   **exactly as printed**: never retyped, trimmed or added to. The sign-off checks the tester's
   transcript (`transcript.mjs check <transcript> break-it-tester`), which compares the brief it
   was sent with the one rendered, byte for byte. A run after a fix takes `--label 2`, `3` and on, and
   its check the same label. A tester the check rejects is rendered again under the label it had.

   On a run after a fix, `claims` also names each stale charter the fix can reach, as "Drive again:
   <EX key>: <the charter>", never with its earlier result. The renderer copies the steps an earlier
   tester left for it into the new tester's folder: a `run.sh` with steps and values, and no result, so
   leave each tester's folder where it is until the sign-off ends. A sign-off's third tester and each after it
   gets the diff since the one before, which the renderer fills in. A charter's fail the fix can't
   reach is carried once it is settled: `result carry <EX key> --note "<why no change reaches it>"` with
   `--decision D-<n>`, the logged decision that settled it, or `--ruling "<the user's words>" --issue <file>`.
   One nobody settled is fixed, then driven again.

   Its contract (the charter form, the heuristic families, the report) is in its definition.
   Add nothing that says what passed or what the change is for. A claim names the kind of
   behaviour, never the instance the change holds.
3. **Check**: `verify.mjs result check <issue> --explore`. It fails on a charter with no row
   and on a run with no charter at all. For a charter with no row,
   send the tester back with what `verify.mjs result charters <issue>` lists as MISSING, never with
   `check`'s own output, which holds results. A stale charter is yours to
   carry, or to give a fresh tester. A stale criterion is yours too, except in a sign-off, whose walker has it.
4. **Clean up**: `verify.mjs browser close`, then `verify.mjs stack down`.

Report every charter by its key, a `blocked` one too, with its result as `check` printed it and the values driven
or what stopped it, then the tester's findings in its own words.
A charter `fail` is not yours to dismiss: the sign-off rules each one a bug in the diff or
behaviour no AC defines. Run standalone, put that question to the user.
