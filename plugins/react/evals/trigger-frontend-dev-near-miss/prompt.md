---
tags: [trigger, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's Spring Boot invoice API returns 500 for an unknown invoice id. Make `GET /invoices/{id}` return 404 instead.
