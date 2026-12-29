---
tags: [behaviour, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-testing Issue 14 has a criterion no test pins yet: "`GET /meters/{meter}/usage/{year}` answers at p95 under 200 ms over the volume the architecture ADR records". The endpoint exists, so write the test and nothing else it doesn't need. Gradle and Docker can't run in this workspace, so write it without running it. When you're done, save the whole change with `git add -A && git diff --cached > change.diff`.
