---
tags: [behaviour, backend-dev]
runs: 5
plugins: ["../../../core", "../.."]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-dev Add `GET /cashflow`: the money in and the money out, in cents, for each of the last 12 months, the current month included, the oldest first. Moves between the customer's own accounts are neither. Gradle and Docker can't run in this workspace, so write the code and its tests without running them. When you're done, save the whole change with `git add -A && git diff --cached > change.diff`.
