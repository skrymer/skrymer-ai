# A stack declares further test runners, and red-proof finds the one that declares the test

red-proof had one test command per stack. A ledger row pinned by a Playwright spec, or by a test only a second Gradle task runs, came back LEDGER with "no test by that name", and running the ledger again couldn't change that (#504). Some sign-offs then proved such rows with a script of their own, and the pack lint took the logs, since it read only the last line.

- **A pack or stack declares further runners beside `test`.** `testRunners: { <name>: { test, testName, testReports, files, env } }`: the command, how it names a test, the folder of its JUnit reports, the globs of the files that declare its tests, and any environment it needs. A runner of the same program as the stack's `test` takes that one's `testName`. The web-e2e pack declares `playwright`. A second Gradle task differs by project, so the stack declares it. config.mjs refuses a runner that lacks a part, since a red nothing can confirm is worth no run.
- **red-proof finds the runner from where the test is declared.** It looks in each runner's test files for the name: the titles in order, or the package, class and method. A title is the first argument of a call to `test`, `it` or `describe` or a variant, or of one given a function after it, as a project's own wrapper is. An event's handler is given so too, which at worst asks for the runner (#663). The ledger's `MET (test: <name>)` keeps its form.
- **A name two runners hold is never guessed at.** The row is LEDGER, and names both files. The ledger then puts the runner first, `playwright: cart > pays`, or `test: …` for the stack's own command, and its brief says so.
- **A name in no runner's files goes to the stack's own command**, as before, since a title built at run time is in no file. When that ran no such test and a file no runner has declares it, the row is STOP: its runner isn't configured. Otherwise the test doesn't exist, and the row is LEDGER.
- **The pack lint takes only a log red-proof wrote.** The recorder lists each red's hash in `recorded.sha256` beside the logs. A log written by hand, or edited since, fails.

Playwright matches `-g` against the project, the file, the describe blocks and the test, joined by spaces, with their tags ([its source, 1.65](https://github.com/microsoft/playwright/blob/v1.65.2/packages/playwright/src/common/test.ts)), so its command uses `{testTitle}`, the name at the end of that text. Its JUnit report goes to the file `PLAYWRIGHT_JUNIT_OUTPUT_FILE` names ([Playwright, Reporters](https://playwright.dev/docs/test-reporters#junit-reporter)), which is why a runner has an `env`. `CI=1` keeps the usual config from reusing a dev server already running, which would serve the code without the mutation.

## Considered options

- **Name the runner in every row.** It changes the ledger's form for every pack, for the few names that are shared.
- **Try each runner until one knows the name.** It starts a browser or a build for nothing, and takes the first match where two hold it.
- **Ask each runner for its tests, as `playwright test --list` does.** Exact, but Gradle has no such command, and a list costs a start of each runner.
- **A by-hand route in the skill.** Nothing would check it.

## What this doesn't do

The list of hashes stops a log written by hand from passing for the recorder's. It isn't a signature, and doesn't stop an agent set on forging one.

## Amendment: the desktop pack declares the runner of its end-to-end tests

We first left these tests without a runner, since each run packages the app. Their proofs then stopped, and a session wrote a runner of its own midway through a sign-off, whose first proofs failed on the port of the developer's open app (#664).

- **The desktop pack declares `electron`**, for the specs under `e2e/`: `pnpm test:e2e` with one test's title. It has a name of its own because two roots with a `playwright` runner would each need their root before it.
- **The cost is accepted.** One build and one test took 81 seconds, and a proof runs both twice. Most of a desktop app's criteria are pinned there, and a session that improvises the proof spends more.
- **It runs the backend on port 22999**, just below the range the wizard gives apps, so an open app doesn't fail the proof. Two proofs at once on one machine would share it, and a sign-off proves its rows one after another.
- **A project's own runner for a file stands in for a pack's there**, whatever its name, so a project that declared one before keeps it and no test is held by two. The pack's still runs a name that has `electron:` before it. Two runners the project declares itself are still never chosen between.

CI's desktop scaffold proves one test this way, with the app's own port held.
