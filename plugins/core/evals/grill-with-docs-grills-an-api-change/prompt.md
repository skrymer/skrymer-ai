---
tags: [behaviour, grill-with-docs]
runs: 3
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/core:grill-with-docs `GET /api/orders/{id}` should answer the total in cents instead of a decimal amount.
