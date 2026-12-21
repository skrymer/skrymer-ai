---
tags: [trigger, backend-migrations]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's Spring Boot invoice API on PostgreSQL needs a due date on invoices, and invoices already exist in production. How do I add the column with Flyway, and can I just edit `V3__invoices.sql`, since it has only been on main for a week?
