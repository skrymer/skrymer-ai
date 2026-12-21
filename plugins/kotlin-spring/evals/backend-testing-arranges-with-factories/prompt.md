---
tags: [behaviour, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-testing `GET /customers/{email}/orders` has no test yet. Write its API test in `api/src/test/kotlin/com/initech/shop/orders/api/OrderHistoryApiTest.kt`: a customer's orders come back newest first, and an unknown customer is answered 404. Any test helper you write goes in `api/src/test/kotlin/com/initech/shop/orders/OrderFixtures.kt`. Docker can't run in this workspace, so don't run the build.
