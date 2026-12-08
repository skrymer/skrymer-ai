---
tags: [behaviour, backend-dev]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-dev Add a way to rename a customer in Initech's customer API: `PATCH /customers/{id}` with a new name. A name is 1 to 100 characters and not blank. Gradle can't run in this workspace, so write the code and its tests without running them.
