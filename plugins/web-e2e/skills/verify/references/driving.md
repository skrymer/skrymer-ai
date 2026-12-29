# Driving the browser

How a walk-through drives an AC, and how the break-it tester drives a charter: the same way,
through `verify.mjs browser`, which runs `playwright-cli` (ADR 0012). There is no other driver.

## Sessions

- `verify.mjs browser open <url>` opens one headless session per target and prints the command
  that drives each one, and the directory its screenshots go in. Use those commands as printed.
  Add `--headed` only when the user asks to watch.
- Drive the URL `verify.mjs stack up` printed, never the port you expected.
- Drive a target only in its own session. A result at one target says nothing about another.
- `verify.mjs browser close` when you're done.

## Acting

- `goto` the screen, `snapshot` for element refs, and act by ref: `click e12`, `fill e5 "…"`,
  `press Enter`. Never by pixel coordinates.
- `fill` sets a field's value at once, while `type` sends keys. Drive the golden path and one
  boundary with `type`, since keystroke and blur timing is where some bugs live. Check the
  field's value after typing into it.
- Assert a precondition before a committing click. A selector that matches nothing changes
  nothing, and the Save after it saves the record unchanged: a probe that reads as passed.
- Seed data over the API (`verify.mjs api`), not through the UI, unless the setup is what you
  are driving. To act as a second user, mint one (`verify.mjs api users 2`) and sign that
  session in as them.
- **A modal state blocks `snapshot`**: with a file chooser or a dialog open, every command answers
  that it doesn't handle the modal state. Clear it first, `upload <file>` for a file chooser,
  `dialog-accept` or `dialog-dismiss` for a dialog, then snapshot again.
- **The same steps for three or more inputs** go into one script. Drive the first input by single
  commands, to learn the steps. Then `--raw run-code --filename=<file>` runs them for the rest and prints
  what the script returns. It finds each element by role or label, clicks and types as a person
  would, and never calls the API or runs code in the page instead (`fetch`, `page.request`, `page.evaluate`).
  After each input it waits for a new result that names that input, since another one's row, or its
  own from an earlier run, reads as a pass. At the first one missing it stops and names the input: one
  it never reached has no result.
  It can't read a list from disk, so the inputs stand in it. Write it outside the repo.

  ```js
  async (page) => {
    const rows = page.getByRole('list', { name: 'Imports' }).getByRole('listitem')
    const shown = []
    for (const file of ['two.csv', 'three.csv', 'four.csv']) {
      try {
        const mine = rows.filter({ hasText: file })
        const before = await mine.count()
        await page.getByLabel('Import a file').setInputFiles(`<the files' folder>/${file}`)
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

## Shims

- Force a failure or a network error with `route` on the one request, never with a real
  value that happens to fail some other way. Say so in the note, and `unroute` after.
- `route` can't hold a request or match its method. Add such a route with `run-code`, and pass on
  what the shim isn't for with `route.fallback()`. Make a hold longer than the commands you run
  under it, a few seconds each:

  ```sh
  # hold each save for 15 seconds, then let it through
  run-code "async page => { await page.route('**/api/orders*', async route => { if (route.request().method() === 'POST') await new Promise(r => setTimeout(r, 15000)); await route.fallback() }) }"
  # fail each save, while reads go through
  run-code "async page => { await page.route('**/api/orders*', route => route.request().method() === 'POST' ? route.fulfill({ status: 503, body: '{}' }) : route.fallback()) }"
  ```

- `route-list` doesn't list a `run-code` route, and `unroute` doesn't remove it, so it would change every
  later probe. Clear it with `run-code "page => page.unrouteAll({ behavior: 'ignoreErrors' })"`, then
  `reload`. Name each shim in the note, as you do a `route`.
- Reload before reading the page again after a shim, or after a write made straight to the API.
  Neither re-reads the page's data, so a stale row isn't a finding until a fresh page shows it.

## Steps kept for the next tester

A break-it tester keeps each charter's steps as `<key>/run.sh` in its input folder, with the input files
beside it. It is run as `sh <key>/run.sh '<the drive command>' '<the verify command>'`, whoever runs it:

  ```sh
  here=$(cd "$(dirname "$0")" && pwd)
  drive="env $1"
  verify=$2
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

Before you navigate away from what you drove:

- `screenshot --filename=<the dir open printed>/<target>/<key>.png`, where the key is the AC's
  or the charter's, of what proves the result.
- `console error` and `requests`: an uncaught error, or a 5xx from the app's own server, makes
  the result a `fail` even when the screen looks right.
- `verify.mjs browser layout <target>` on the screen. A finding on what you drove is a `fail`.
  One elsewhere on the page goes into the note.

Then record the result through `verify.mjs result record`, with the screenshot and a note that
names the values you drove.
