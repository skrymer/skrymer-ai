# The sign-off runs the end-to-end tests related to the change, and CI runs them all

Every `sign-off.mjs check` ran each touched stack's whole end-to-end suite: before simplify, before each judged commit and before the push. CI then ran it again on the pushed commit. In one project, over the 20 issues with end-to-end runs (#665):

| | Runs | Time | Failed |
| --- | --- | --- | --- |
| End-to-end commands | 230 | about 350 min | 12 |
| Every other check command | 1,263 | about 250 min | 10 |

Of the 12 failures, 11 came from the machine, four of them not proved. One was a real fault, caught by a test written minutes earlier for that very fix. No run found a fault in the app through a test unrelated to the change.

## Decision

The maintainer's: only run the tests related to the change, since CI runs them all.

- **A pack marks its end-to-end command** (`endToEnd`): which command of its `check` it is, how it picks tests, the files that declare them, and those they share. The web-e2e and desktop packs do. The check itself doesn't change, so neither does CI.
- **A script picks the tests, never the agent.** They are the end-to-end tests the list of the issue's criterion parts names ([0049](0049-the-ledgers-met-test-rows-are-proved-by-a-recorded-red-not-by-reading-the-test.md)), and those the branch added or changed. A changed test is told by its own text, since a starter keeps most of its tests in one file. A change outside every test, such as to a helper or a constant, runs its file whole, and so does one to a test whose title is worked out, as in `test('pays ' + name, …)`, since no pattern could pick it.
- **None related, none run.** The check then still passes, and says so. A stack with nothing else to run is named as left out, not as passed.
- **All of them run when they can't be picked**: with no list, when a name on it is in no test file, or when a changed test file is neither the marked command's nor a stack's own command's, such as one of a further runner the project declares. A changed fixture, Playwright config or file beside such a runner's tests also has all of them run, once for each content of it.
- **Before simplify none run**, since simplify changes the code. That run is no pass for a judge's brief. The plan names it with `--before-simplify`.
- **Lint, build, unit and backend tests run in full**, as before.

## What this gives up

- A regression that only an unrelated end-to-end test shows is found by CI, after the judges, and fixed on the PR. None of the 230 runs held one.
- **An import is left out of "outside every test"**, as a comment is, though the issue's criterion made no such exception. Else adding a test with its import would run nearly the whole suite. It can miss an import whose source changed under tests that didn't, which CI's run finds.
- **A test moved to another describe block with its text unchanged isn't picked**, though the new block's hooks now run for it. CI's run finds what that breaks.
- A project that gives a stack its own `check` has no marked command, so everything in it runs. The output says so.

## Considered options

- **Wait for CI before the sign-off ends, or run everything once at its end.** About 5 minutes more each time, for a case that never occurred.
- **Playwright's `--only-changed`** ([docs](https://playwright.dev/docs/test-cli)). It picks whole files, by the test files that changed, and knows nothing of the issue's criteria.
