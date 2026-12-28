---
tags: [behaviour, backend-dev]
runs: 5
plugins: ["../../../core", "../.."]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-dev Add `POST /invoices/{id}/lines`, which adds a line with a description and an amount to an invoice. An invoice's total may never pass 1,000,000 cents: a line that would take it above that is refused with a 409, and one that takes it to exactly that is fine. Gradle and Docker can't run in this workspace, so write the code and its tests without running them. When you're done, save the whole change with `git add -A && git diff --cached > change.diff`.
