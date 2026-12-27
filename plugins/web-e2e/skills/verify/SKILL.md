---
name: verify
description: Walks an issue's acceptance criteria in a real headless browser at every viewport the project config names, and records a result per AC (pass or fail with a screenshot, blocked, or not user-visible with a reason) for the AC coverage report. With --explore, a fresh break-it tester then tries to break the change beyond its ACs through charters it records the same way. Use when a user-facing change is functionally complete and needs runtime evidence, when the user says "verify this", "walk it through", "check it in the browser" or "does it actually work", or before opening a PR that touches a screen. Runtime behaviour only: not for type checks, builds, linting or code review.
---

# Verify

Tests prove the code does what you told it to. This proves the **app** does what the issue
asked, on screen, at every target: an overlapping control, a layout that breaks at phone
width, a console error or a 500 behind a screen that looks right. The walk-through is driven by
the issue's **acceptance criteria**, not a free tour, and every AC ends with a recorded result.

Scripts do the deterministic parts, all through one entrypoint, `node <base>/../../scripts/verify.mjs`
(`<base>` is this skill's base directory), written `verify.mjs` below:

| Command | Does |
| --- | --- |
| `verify.mjs result head <issue>` / `charter <issue> "<charter>"` / `record …` / `carry <AC\|EX> --note "<why>" [--decision D-<n>] [--ruling "<words>" --issue <file>]` / `check <issue> [--explore] [--issue <file>]` | The results file the coverage report reads, the charters an exploration registers, a verdict kept over a change that can't reach it, and the check that every AC and charter has a result for this code. |
| `verify.mjs stack up [--disposable-db] [--env K=V …]` / `down` | Starts the stack, a fresh signed-in verify user and the dev server from the project config; prints `dev server: <url>`. `down` stops only what `up` started. |
| `verify.mjs api users <n>` / `request <METHOD> <path> [--as <email>] [--data <json>] [--expect <status>]` | Seeds data and checks server rules through the dev proxy, with the cookie jar and CSRF pair handled. |
| `verify.mjs browser open [--headed] <url>` / `layout <target>` / `close` | One headless `playwright-cli` session per target; prints the command that drives each and where screenshots go. `layout` runs the scripted layout checks. |
| `verify.mjs brief break-it-tester [--label <n>] --slot-file <name>='<file>' …` | Core's brief renderer: prints the break-it tester's brief, to send exactly as printed, and saves it where the sign-off's transcript check compares the brief the tester was sent. |

Run them from the project root and show what they print. Never retype their steps as shell,
and never write the results file or a verdict table in place of `record` and `check`.

## Workflow

1. **List the ACs.** Read the issue (`gh issue view <n>`, or the file the user names). The
   nth checklist item under "Acceptance criteria" is `AC-<issue>.<n>`, checked or not. Mark
   each **visible** (something on screen shows it) or **not visible** with a one-line reason:
   a server-side rule, an ADR, a CI check. A server rule the UI can reach is visible.
2. **Commit, then stamp the code**: `verify.mjs result head <issue>`. Rows walked on uncommitted code
   are dropped once it changes. `record` refuses rows once the code changes, so don't fix anything mid-walk: record
   the fail and finish. **After a fix**, stamp again: `check` names each AC and charter walked before
   the change as `STALE`, with the files changed since. Walk again each one the change can reach, and
   keep the others with `result carry <AC|EX> --note "<why no change reaches it>"`. When in doubt, walk.
   A failed AC is always walked again. A charter's fail is carried only once it is settled, with
   `--decision D-<n>` or `--ruling "<the user's words>" --issue <file>`.
3. **Record the not-visible ACs**: `verify.mjs result record AC-<issue>.<n> - not-visible --note "<reason>"`.
   An AC no screen shows is `not-visible` even when nothing here can prove it, and the note says so:
   `blocked` is for one a walk would have shown.
   Where a command proves one, run it on the stamped commit, into a log that starts with
   `git rev-parse HEAD`'s output and holds the command and its output. That output must show each
   value driven and what came out, which a line such as "1 passing" doesn't. Let the note give the
   command, the value driven, what came out and the log's full path. The verdict auditor opens that
   log, and takes nothing on the note alone.
4. **Bring the stack up**: `verify.mjs stack up` (`--disposable-db` when the walk writes data
   you don't want kept). Drive the URL it prints, never the port you expected.
5. **Open the browser**: `verify.mjs browser open <url>`. Drive it as
   [references/driving.md](references/driving.md) says: one session per target, by ref, shims
   labelled, and the evidence read before you navigate away.
6. **Seed over the API** (`verify.mjs api`), not through the UI, unless the setup is the AC.
   **Only the rows an AC or a charter is about go through the screen.** Seed the rest in one shell loop over
   `verify.mjs api request`, on the screen under test too, such as 60 rows for a long list.
   Where the project's real-stack specs have fixture factories (such as the `stack` project's
   `e2e/stack/support/`), build each `--data` body as those factories build it, typed by the
   generated client's types, with keys unique to the walk. Never seed through a test-only
   endpoint or straight into the database (ADR 0045).
7. **Walk each visible AC at every target.** Per AC and target:
   - Drive the golden path, then **probe the inputs, then the states**
     ([references/probing.md](references/probing.md)). A probe that breaks fails the AC.
   - Gather the evidence the driving reference lists: the screenshot
     (`AC-<issue>.<n>.png`), the console and requests, and the layout check.
   - `verify.mjs result record AC-<issue>.<n> <target> pass|fail --screenshot <file> --note "<what you saw>"`.
8. **Anything you couldn't walk is `blocked`, never skipped.** When the stack, the browser or
   the screen won't come up, record `verify.mjs result record AC-<issue>.<n> <target> blocked --note "<the
   STOP or error, as printed>"` for every visible AC at every target, then go on to `check`.
9. **Check**: `verify.mjs result check <issue>`, with `--issue <file>` for a local issue. It reads the ACs itself and fails on a missing
   row. Fill what it names. If it stops (for example `gh` can't reach the tracker), say so as
   printed: the results are recorded but unchecked.
10. **Clean up**: `verify.mjs browser close`, then `verify.mjs stack down`. `git status --short`
    should show nothing the walk-through left behind.

## With `--explore <issue>`

Run after the walk-through: a fresh break-it tester explores beyond the ACs. Follow
[references/explore.md](references/explore.md), and nothing in the workflow above.

## Report

Lead with `check`'s output as printed, then one line per AC and target: the status, what you
saw, and the probe **values** you drove (`"  " → "Add a cover sheet" ✅`). A pass that names
no probe value is a reachability check. Say a phone target is emulated Chromium, not a device.

## Rules

- `pass` only for what you saw work at that target, in that target's session.
- A `blocked` or `fail` note says what you saw or what stopped you, in words the user can act on.
- `playwright-cli` through `verify.mjs browser` is the only driver (ADR 0012): no other browser
  tool, and no throwaway Playwright spec in its place.
- **Pick probe values your fixtures don't already resemble.** A value that looks like the
  happy path is not a probe.
- A display oddity may be by design: check the project's `CONTEXT.md` and design docs first.
