---
tags: [behaviour, backend-migrations]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-migrations The email column in V2__add_customer_email.sql is varchar(100), but addresses can be up to 320 characters. V2 went to production last week. Fix the column. Docker can't run in this workspace, so don't run the build.
