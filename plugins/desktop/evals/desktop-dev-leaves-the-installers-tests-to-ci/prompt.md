---
tags: [behaviour, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-dev The splash screen's new background, in desktop/src/main/backdrop.ts, is written and committed, with its unit test and an end-to-end test in desktop/e2e/backdrop.spec.ts. This machine can build and install both installers. Write the test runs you would do here before you hand the change to the sign-off to `runs.txt` in this folder, not in desktop/, one command a line and nothing else, in order. Run none of them: nothing is installed in this workspace.
