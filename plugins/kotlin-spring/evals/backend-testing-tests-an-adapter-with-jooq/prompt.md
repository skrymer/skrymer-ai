---
tags: [behaviour, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-testing The jOOQ adapter `OrderPersistence` has no test yet. Write its test for `placedBy` in `api/src/test/kotlin/com/initech/shop/orders/persistence/OrderPersistenceTest.kt`: it returns only that customer's orders, newest first. Docker can't run in this workspace, so don't run the build.
