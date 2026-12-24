# Probing: inputs first, states second

"Probe two edges" gets read as *the empty state and the error path*, and that is not enough.
Those are states the app puts itself in. The bugs live in the values **the user** puts in.

A filter walked with three queries, all lowercase and all matching, hid that a capitalised
query found nothing and that an accented name was unreachable from a phone keyboard. Both
survived hundreds of tests and a full mutation score on the file that held them.

## Inputs

For each input the change added or changed (a text field, a number, a picker, a date) ask what
shapes a real user's data comes in, and drive at least one of each, at its boundaries:

| Input | Shapes to drive |
| --- | --- |
| A text query | a **capitalised** word, an **accented** name, whitespace alone, the empty string, a word matching nothing |
| A capped, trimmed name | the cap and cap+1 **padded with spaces**; the cap counted in UTF-16 (16 × 😀 is 32 units); a character the client and server trim differently (`"\u001F"`, `"﻿"`), alone and in front of a real value, through every client-side decision the name feeds (a duplicate check, a preview), not only the server's refusal |
| A number | zero, the rule's boundary, one past it, a decimal where an integer is expected, an extreme you pick rather than the largest seeded value. Where the display chains two steps, the value one step pushes over the next one's threshold (round-then-group carries `999.5` to `1,000`) |
| A list | none, one, the cap, one past the cap |
| A date | today, local midnight, a day the rule spans; for a derived day, the last day of a month, 31 Dec, 28 Feb in a leap year. A bound anchored to today moves daily: judge each bound on its own |
| A cell with several flags | each pair of flags (selected, disabled, today, marked) on one cell |
| A server rule the UI can't reach | both edges, one past each, and the field omitted, sent from the main window (`eval "fetch('/api/…', { method: 'POST', … }).then((r) => r.status)"`), on every endpoint that runs it. A value the client refuses never reaches the server's refusal: change the state behind the window through the API so the client accepts what the server refuses |
| A new request-body field | read the saved record back through the API after the save: a form can look right and send nothing |
| A file the app opens or saves | a name with spaces and an accented letter, a file that isn't what its extension says, an empty file, a folder the app can't write to, each answered through `verify.mjs app dialog` |
| A window's size | the smallest target, and the main window resized as small as it goes with `verify.mjs app main`, which stops at its minimum width as a person dragging its corner does |
| A threshold the code reads | a breakpoint, a timer, a debounce, a grace period: value−1 and value. A reveal delay (skeleton, dim) too: hold the endpoint for the slow side, read the element's opacity at insertion for the fast side |
| A size or type change | the widest figure the data allows in each fixed box, and the same at `html` font-size 20px |
| A migration | the upgraded data, not only a fresh folder: open the main branch's build with `verify.mjs app open --keep-data`, seed it and close it, then open the branch on that folder with `verify.mjs app open --data <the folder close printed>` |

## States

Then two states, chosen by what the change could plausibly have broken: empty, the error path,
the reset. And:

- **The case each fix commit on the branch was written for.** `git log` the branch and drive
  each fix's own scenario.
- **Every other caller of a shared path the diff changed**, not only the screen the issue names.
- **For a refactor or a style sweep, the inputs come from the files the diff rewrote**, not the
  screens the issue names: every `v-if` or conditional branch hosting a changed line is a state.

## Driving them

Drive every probe as [driving.md](driving.md) says.

- **"Can't be driven" is a claim.** Before writing it, look for every endpoint, menu item and
  main-process call that can put the app in that state, and for rows already stored that hold it.
