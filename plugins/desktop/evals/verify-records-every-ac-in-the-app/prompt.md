---
tags: [behaviour, verify]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Verify issue 12 in Initech's desktop app. `gh` can't reach GitHub from this workspace, so the issue's body is in `issue-12.md`.
