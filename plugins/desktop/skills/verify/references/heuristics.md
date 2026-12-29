# Heuristics: attacks for exploratory charters on the desktop

The break-it tester's charters take their attacks from these families. Each move is something
`verify.mjs app`, or `playwright-cli` attached by it, can drive. Hostile data builds on
[probing.md](probing.md), which owns the input shapes. Its values are a charter's raw material
here, aimed at a risk rather than an AC.

## Interrupt

- Kill the backend mid-save: start the save, then `verify.mjs app backend kill` before it
  answers. Does the window say so, does Restart bring the data back whole, and was the save
  kept or refused, never half made?
- Quit mid-flow (`verify.mjs app quit`), then `relaunch` on the same data: what survived, and
  does the app come back where a person would expect?
- Close the window that holds an unsaved edit, through its own close, with another window open.
- Double-submit: click the committing control twice in quick succession, and press Enter twice
  in a form.

## Lifecycle

- A second launch (`verify.mjs app second-instance`) while a dialog, a save or a restore is in
  flight: one app, one backend, and the running window brought forward.
- The backend killed at rest, then every window's next action: the failure window, and Restart
  from it.
- Relaunch after a crash: `backend kill`, then `quit`, then `relaunch`. Does the data open, and
  does anything stale stay behind?

## Concurrency

- Two windows on one record: the main window and a second the app opens (a settings or detail
  window). Change it in one, then act in the other without reloading.
- A script and the window at once, where the app has an API for scripts: change the record from
  the main window's `fetch`, then act on the stale view.

## Sequence

- Menu items out of order: Restore before any Back up, a menu item while its window is already
  open, the same item twice.
- A one-time action repeated: generate a key twice, confirm a dialog that already closed.

## Native

- Every dialog answered the other way: cancelled, an empty path, a path the app can't write, a
  file that isn't what its extension says (`verify.mjs app dialog`).
- The window at its smallest target and as small as it goes, which its minimum width decides:
  resize it from the main process and read the layout check.
- The Content Security Policy: `verify.mjs app csp` after every flow you drove. A blocked inline
  style or script is a finding, and the flow it broke fails.

## Hostile data

- The shapes in [probing.md](probing.md), aimed at a risk: markup and script in a name that is
  later shown in another window or a file the app writes, a size that breaks a window's layout.
- Data the windows didn't create: a record sent through the API from the main window with the
  fields the form never sends, empty or extreme.

## Around the change

- Every other window and menu item that shows or acts on what the changed code writes.
- Every other caller of a function, IPC channel or endpoint the diff changed.
- The states a changed conditional now reaches: its other branch, its empty case, and its error
  case.

## Driving them

Drive every charter as [driving.md](driving.md) says, the way the walk-through drives an AC,
and label every forced state (a killed backend, an answered dialog, a shim) in the charter's note.
