---
tags: [behaviour, msw]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:msw Initech's notes frontend generates its MSW handlers from the OpenAPI document, but a test can still hand-write an `http` handler for our own API and nothing stops it. Make lint refuse that in this frontend. Dependencies can't be installed in this workspace, so don't run the lint.
