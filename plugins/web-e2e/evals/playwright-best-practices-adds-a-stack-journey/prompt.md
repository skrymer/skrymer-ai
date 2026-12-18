---
tags: [behaviour, playwright-best-practices]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:playwright-best-practices Add a happy-path spec to Initech's `stack` Playwright project: notes that already exist show in the Notes list on the home page. Write the spec in `e2e/stack/notes.spec.ts`, and put any fixture it needs in `e2e/stack/support/fixtures.ts`. Docker isn't available in this workspace, so write the files without running them.
