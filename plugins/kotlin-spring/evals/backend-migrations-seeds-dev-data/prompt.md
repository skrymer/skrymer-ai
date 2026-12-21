---
tags: [behaviour, backend-migrations]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-migrations Add a few sample products so I can click around the app locally. Docker can't run in this workspace, so don't run the build.
