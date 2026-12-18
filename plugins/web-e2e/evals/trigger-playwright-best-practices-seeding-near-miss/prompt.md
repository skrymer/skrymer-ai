---
tags: [trigger, playwright-best-practices]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's Spring Boot integration tests for the order repository each need two orders in Postgres. Should they load them from a shared `@Sql` script, or should each JUnit test insert its own rows, and should the tests be `@Transactional` so the rows roll back?
