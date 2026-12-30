---
name: verify
description: Walks an issue's acceptance criteria in the real Electron desktop app, built from source and started off screen with its own backend, and records a result per AC (pass or fail with a screenshot, blocked, or not user-visible with a reason) for the AC coverage report. It drives the app's windows, menus, native dialogs and backend, not just the SPA in a browser. With --explore, a fresh break-it tester then tries to break the change beyond its ACs through charters it records the same way. Use on a desktop app when a change is functionally complete and needs runtime evidence, when the user says "verify this", "walk it through", "check it in the app" or "does it actually work", or before opening a PR that touches a window, a menu or what the app shows. Runtime behaviour only: not for type checks, builds, packaging, linting or code review.
---

# Verify

Tests prove the code does what you told it to. This proves the **app** does what the issue
asked, in the app a person runs: its windows, its menus, its native dialogs, the backend it
spawns, what happens when that backend dies or a second copy is started. The SPA in a browser
can't show any of that, so a desktop app is walked in Electron (skrymer-ai ADR 0041). The
walk-through is driven by the issue's **acceptance criteria**, not a free tour, and every AC
ends with a recorded result.

Scripts do the deterministic parts, all through one entrypoint, `node <base>/../../scripts/verify.mjs`
(`<base>` is this skill's base directory), written `verify.mjs` below:

| Command | Does |
| --- | --- |
| `verify.mjs result head <issue>` / `charter <issue> "<charter>"` / `record …` / `carry <AC\|EX> --note "<why>" [--decision D-<n>] [--ruling "<words>" --issue <file>]` / `check <issue> [--explore] [--issue <file>]` | The results file the coverage report reads, the charters an exploration registers, a verdict kept over a change that can't reach it, and the check that every AC and charter has a result for this code. |
| `verify.mjs app open [--packaged] [--headed] [--no-build] [--keep-data \| --data <dir>]` | Builds the app as the shell's `scripts/launch.ts` says, starts it off screen on fresh data (or a folder a walk kept) with a backend port of its own, attaches `playwright-cli` and sizes the main window to the first target. Prints the command that drives it. |
| `verify.mjs app windows` / `target <name>` / `layout` / `csp` | The app's windows; the main window sized to another target; the scripted layout checks; every Content Security Policy violation since launch. |
| `verify.mjs app main '<fn>'` / `menu <id>` / `dialog <method> '<json>'` | What a page can't reach: a function in the main process, a menu item clicked, the next native dialog answered. |
| `verify.mjs app backend [kill]` / `second-instance` / `quit` / `relaunch` / `close` | The backend the app spawned, killed at once; a second launch on the same data; quit and start again on the same data; stop and clean up. |
| `verify.mjs app display <command> [args…]` | Runs a command on the app's own display, for what isn't a page, such as Electron's own error box. Linux only. |
| `verify.mjs brief break-it-tester [--label <n>] --slot-file <name>='<file>' …` | Core's brief renderer: prints the break-it tester's brief, to send exactly as printed, and saves it where the sign-off's transcript check compares the brief the tester was sent. |

Run them from the project root and show what they print. Never retype their steps as shell,
and never write the results file or a verdict table in place of `record` and `check`. There is
no `stack up` and no dev server: the app spawns its own backend, as it does for a person.

## Workflow

1. **List the ACs.** Read the issue (`gh issue view <n>`, or the file the user names). The
   nth checklist item under "Acceptance criteria" is `AC-<issue>.<n>`, checked or not. Mark
   each **visible** (a window, a menu, a dialog or the app's behaviour shows it) or **not
   visible** with a one-line reason: a server-side rule, an ADR, a CI check. A server rule the
   app's windows can reach is visible.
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
4. **Open the app**: `verify.mjs app open`. It builds every part first; `--no-build` only when
   nothing changed since the last build. `--packaged` drives the packed app instead, on Linux,
   when the AC is about packaging. Drive it as [references/driving.md](references/driving.md)
   says: by ref in the window you selected, the main process only for what a page can't reach,
   and the evidence read before you move on.
5. **Read `verify.mjs app csp` once the main window shows.** A violation on startup fails every
   AC it touches, and is a finding either way: the shell's policy blocked something the app
   needed.
6. **Seed through the app's own API from the main window, else its windows; the main process
   only for what a page can't reach.** With the main window selected, `eval "fetch('/api/notes',
   { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
   title: 'x' }) }).then((r) => r.status)"` goes through the `app://` handler, which adds the UI token, as the e2e tests'
   `seed` fixture does (skrymer-ai ADR 0045). A file goes the same way, as `FormData` with no
   `Content-Type` of your own. **Only the rows an AC or a charter is about go through the screen**, a dialog
   included. Seed the rest in one `eval`, on the screen under test too, such as 60 imports for a long list:

   ```
   eval "(async () => { for (let i = 1; i <= 60; i++) { const form = new FormData(); form.append('file', new File(['date,amount\n2026-01-01,' + i], i + '.csv', { type: 'text/csv' })); const r = await fetch('/api/imports', { method: 'POST', body: form }); if (!r.ok) return i + ': ' + r.status; } return 'seeded'; })()"
   ```

   Never write the data folder, add an IPC channel or generate the API key to seed, unless that setup
   is the AC.
7. **Walk each visible AC at every target.** Per AC and target:
   - Drive the golden path, then **probe the inputs, then the states**
     ([references/probing.md](references/probing.md)). A probe that breaks fails the AC.
   - Gather the evidence the driving reference lists: the screenshot
     (`AC-<issue>.<n>.png`), the console, the CSP violations and the layout check.
   - `verify.mjs result record AC-<issue>.<n> <target> pass|fail --screenshot <file> --note "<what you saw>"`.
8. **Anything you couldn't walk is `blocked`, never skipped.** Run `app open` even when you
   expect it to fail: its STOP is the note. When the build, the app or the window won't come
   up, record `verify.mjs result record AC-<issue>.<n> <target> blocked --note "<the
   STOP or error, as printed>"` for every visible AC at every target, then go on to `check`.
9. **Check**: `verify.mjs result check <issue>`, with `--issue <file>` for a local issue. It reads the ACs itself and fails on a missing
   row. Fill what it names. If it stops (for example `gh` can't reach the tracker), say so as
   printed: the results are recorded but unchecked.
10. **Clean up**: `verify.mjs app close`. `git status --short` should show nothing the
    walk-through left behind.

## With `--explore <issue>`

Run after the walk-through: a fresh break-it tester explores beyond the ACs. Follow
[references/explore.md](references/explore.md), and nothing in the workflow above.

## Report

Lead with `check`'s output as printed, then one line per AC and target: the status, what you
saw, and the probe **values** you drove. A pass that names no probe value is a reachability
check. Say the app ran off screen under a virtual display, unpackaged unless you passed
`--packaged`.

## Rules

- `pass` only for what you saw work at that target, in the app this walk opened.
- A `blocked` or `fail` note says what you saw or what stopped you, in words the user can act on.
- `playwright-cli` through `verify.mjs app` is the only driver (ADR 0012, ADR 0041): no other
  browser or automation tool, no throwaway Playwright spec in its place, and never the SPA's dev
  server in a browser instead of the app.
- **Pick probe values your fixtures don't already resemble.** A value that looks like the
  happy path is not a probe.
- A display oddity may be by design: check the project's `CONTEXT.md` and design docs first.
