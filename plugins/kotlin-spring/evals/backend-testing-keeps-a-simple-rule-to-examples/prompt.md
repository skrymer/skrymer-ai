---
tags: [behaviour, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-testing Write the tests of `shippingCents` in `api/src/test/kotlin/com/initech/shop/orders/domain/ShippingTest.kt`. The issue's criteria: shipping costs 4.95 below 50 euros, and nothing from 50 euros on. The build can't run in this workspace, so write the tests without running them.
