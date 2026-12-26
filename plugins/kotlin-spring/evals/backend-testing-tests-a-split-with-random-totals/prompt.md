---
tags: [behaviour, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-testing Write the tests of `shareDiscount` in `api/src/test/kotlin/com/initech/shop/orders/domain/DiscountTest.kt`. The issue's criteria: the shares add up to the discount for any order, no line gets more than it costs, and each share is within a cent of the line's exact part. The build can't run in this workspace, so write the tests without running them.
