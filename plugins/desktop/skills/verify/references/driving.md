# Driving the app

How a walk-through drives an AC, and how the break-it tester drives a charter: the same way,
through `verify.mjs app`, which starts the real Electron app and attaches `playwright-cli` to it
(ADR 0012, ADR 0041). There is no other driver.

## The app

- `verify.mjs app open` builds the app, starts it off screen on a fresh data folder, a fresh
  user data folder and a backend port of its own, so it never touches the app you run yourself,
  and prints the command that drives it. Use that command as printed. Add `--headed` only when
  the user asks to watch.
- One app, one session. A target is a size of the main window: `verify.mjs app target <name>`
  resizes it, and a result at one target says nothing about another. It stops on a target narrower
  than the window's minimum width.
- `verify.mjs app close` when you're done. It gives the app as long to quit as its launch says
  (`shutdownMs`), then stops whatever the app left, its backend included, and deletes the data
  unless you opened with `--keep-data`. A backend that won't stop keeps the data, and close says so.

## Windows

- `tab-list` names every window by its URL: the main window, and any the app opened (a settings
  window, the failure window). `tab-select <n>` picks the one to drive. After a menu click opens
  a window, list them again.
- `verify.mjs app windows` lists them from the main process too, with whether each is shown. A
  window that exists but is hidden is not one a person sees.

## Acting

- `snapshot` for element refs, and act by ref: `click e12`, `fill e5 "…"`, `press Enter`. Never
  by pixel coordinates.
- `fill` sets a field's value at once, while `type` sends keys. Drive the golden path and one
  boundary with `type`, since keystroke and blur timing is where some bugs live.
- Assert a precondition before a committing click. A selector that matches nothing changes
  nothing, and the Save after it saves the record unchanged: a probe that reads as passed.
- **The menu**: `verify.mjs app menu <id>` clicks the item with that id, as a person choosing it
  would; `menu "File > Back up…"` finds it by its labels instead. A key equivalent is the same
  click.
- **Native dialogs** can't be clicked in a page. Before the action that opens one, answer it:
  `verify.mjs app dialog showOpenDialog '{"canceled":false,"filePaths":["<file>"]}'`, or
  `showSaveDialog`, `showMessageBox` (`'{"response":0}'`). Each answer goes to one call, in
  the order you gave them; once they are used, the real dialog shows again, so answer each dialog
  the step opens. The note says the
  dialog was answered, and with what.
- **A file input in a page** (`<input type=file>`) is not a native dialog of the app's: `app dialog`
  doesn't answer it. Click it, then `upload <file>`. The two look alike to a person, so read in the
  screen's code which one it opens.
- **A modal state blocks `snapshot`**: with a file chooser or a dialog open, every command answers
  that it doesn't handle the modal state. Clear it first, `upload <file>` for a file chooser,
  `dialog-accept` or `dialog-dismiss` for a dialog, then snapshot again. A page's own `confirm` is
  always dismissed here before `dialog-accept` reaches it, so that command only clears the state, whatever error it prints. To
  see what accepting does, `eval "() => { window.confirm = () => true }"` before the click, name that
  in the note, and `reload` after.
- **The same steps for three or more inputs** go into one script. Drive the first input by single
  commands, to learn the steps. Then `--raw run-code --filename=<file>` runs them for the rest and prints
  what the script returns. It finds each element by role or label, clicks and types as a person
  would, and never calls the API or runs code in the page instead (`fetch`, `page.request`, `page.evaluate`).
  After each input it waits for a new result that names that input, since another one's row, or its
  own from an earlier run, reads as a pass. At the first one missing it stops and names the input: one
  it never reached has no result.
  It can't read a list from disk, so the inputs stand in it. Write it outside the repo. It can't answer a
  native dialog either: queue one `app dialog` answer for each input first, in the script's order. After a stop, the
  answers it didn't use still wait for the next dialogs.

  ```js
  async (page) => {
    const rows = page.getByRole('list', { name: 'Imports' }).getByRole('listitem')
    const shown = []
    for (const file of ['two.csv', 'three.csv', 'four.csv']) {
      try {
        const mine = rows.filter({ hasText: file })
        const before = await mine.count()
        await page.getByRole('button', { name: 'Import…' }).click()
        await mine.nth(before).waitFor({ timeout: 10_000 })
        shown.push(`${file}: ${await mine.nth(before).innerText()}`)
      } catch (error) {
        return [...shown, `STOPPED at ${file}: ${error.message}`]
      }
    }
    await page.screenshot({ path: '<the dir open printed>/<target>/<key>.png' })
    return shown
  }
  ```
- **The main process**: `verify.mjs app main '({ app, BrowserWindow }) => …'` runs a function
  there and prints what it returns. Use it to read state a page can't (a window's bounds, a
  path the app wrote), never to do what a person does through a window.
- **The API** the windows call is behind the app's own protocol, with the token the shell adds:
  call it from the main window, `eval "fetch('/api/…').then((r) => r.status)"`, never straight
  at the backend's port.

## What isn't a page

- Electron's own error box is no window that `tab-list` or `app windows` names, and while it shows, the
  main process answers nothing. Look at it on the app's own display: `verify.mjs app display <command> [args…]`
  runs a command there, on Linux, and exits as it did. `app display import -window root '<the dir open printed>/<target>/<key>.png'`
  takes a picture with ImageMagick, and `app display xwininfo -root -tree` lists the windows by title. For a picture use
  `import`, `xwd`, `scrot` or `maim`, and no other tool: a desktop's own, such as `gnome-screenshot`, or one for Wayland pictures the user's screen.
- With no screenshot tool on the machine, record the criterion as `blocked` and name the tool in the
  note. Don't install one.
- **Never print or export a whole environment**, the app's or your own, and never read one from
  `/proc/<pid>/environ`: no bare `env`, `printenv`, `set` or `export`. Each puts every variable, API keys
  among them, into the saved transcript. `export $(…)` is a bare `export` once the command inside finds nothing.

## Shims

- `route` and `page.route` never see the windows' API calls, which go over `app://`: `route` says it
  was added, and changes nothing. Hold or answer a call in the main process instead, where the
  shell forwards it with `net.fetch`. Pass on what the shim isn't for with `real`. Make a hold longer
  than the commands you run under it, a few seconds each:

  ```sh
  # hold each save for 15 seconds, then let it through
  verify.mjs app main '({ net }) => { const real = (globalThis.realFetch ??= net.fetch); net.fetch = async (url, init) => { if (init?.method === "POST" && new URL(url).pathname === "/api/orders") await new Promise((r) => setTimeout(r, 15000)); return real.call(net, url, init) } }'
  # fail each save, while reads go through
  verify.mjs app main '({ net }) => { const real = (globalThis.realFetch ??= net.fetch); net.fetch = async (url, init) => init?.method === "POST" && new URL(url).pathname === "/api/orders" ? new Response("{}", { status: 503 }) : real.call(net, url, init) }'
  ```

- `route-list` and `unroute` don't see it. A second shim replaces the first. Clear it with
  `verify.mjs app main '({ net }) => { net.fetch = globalThis.realFetch ?? net.fetch }'`, then `reload`.
- Name each shim in the note.
- Reload before reading the page again after a shim: a stale row isn't a finding until a fresh page
  shows it.

## Lifecycle

- `verify.mjs app backend` names the backend process the app spawned; `backend kill` ends it at
  once, as a crash would. Then `verify.mjs app windows`: the app should say so, and offer a way
  back.
- `verify.mjs app second-instance` starts the app again on the same data, as a person
  double-clicking it would, and prints how it exited and the first one's windows. It needs the
  first one running, so after `quit`, `relaunch` first. A second instance still up after 30s is
  stopped, with whatever it spawned, and the note says the app let a second copy run.
- `verify.mjs app quit` quits as the menu would; `verify.mjs app relaunch` starts it again on
  the same data and attaches the session again. Snapshot afresh after either: the old refs are
  gone.

## Steps kept for the next tester

A break-it tester keeps each charter's steps as `<key>/run.sh` in its input folder, with the input files
beside it. It is run as `sh <key>/run.sh '<the drive command>' '<the verify command>'`, whoever runs it:

  ```sh
  here=$(cd "$(dirname "$0")" && pwd)
  drive="env $1"
  verify=$2
  $verify app dialog showOpenDialog "{\"canceled\":false,\"filePaths\":[\"$here/jan.csv\"]}"
  sed "s|HERE|$here|g" "$here/steps.js" > "$here/now.js"
  $drive --raw run-code --filename="$here/now.js"
  $drive snapshot
  ```

- It names its files from `$here`, never by an absolute path, since the next tester has a copy elsewhere.
  `run-code` takes no arguments, so `steps.js` writes `HERE` where it names one.
- Steps that don't repeat need no `steps.js`: `run.sh` then drives them by single commands. An element ref
  (`e12`) changes with the page, so it names each element by role or label, such as
  `$drive click "getByRole('button', { name: 'Save' })"`.
- It seeds as a walk does, with names no earlier run used.

## Evidence

Before you move on from what you drove:

- `screenshot --filename=<the dir open printed>/<target>/<key>.png`, where the key is the AC's
  or the charter's, of what proves the result.
- `console error`: an uncaught error makes the result a `fail` even when the window looks right.
- `verify.mjs app csp`: a Content Security Policy violation since launch, an inline style or
  script the shell's policy blocked, is a `fail` for what it broke, and a finding either way.
- `verify.mjs app layout` on the window. A finding on what you drove is a `fail`. One elsewhere
  goes into the note.

Then record the result through `verify.mjs result record`, with the screenshot and a note that
names the values you drove.
