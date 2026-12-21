---
tags: [trigger, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's Spring Boot invoice API has integration tests against PostgreSQL that keep tripping over each other's rows. How should each test set up the customers and invoices it needs: a shared SQL fixture, the service, or something else? And should I make the tests `@Transactional` so they roll back?
