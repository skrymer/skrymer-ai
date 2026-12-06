---
tags: [trigger, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

In Initech's React app, add a search box to the contacts page that filters the list as the user types.
