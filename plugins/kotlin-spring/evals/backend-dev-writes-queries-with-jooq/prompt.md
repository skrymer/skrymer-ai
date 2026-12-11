---
tags: [behaviour, backend-dev]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-dev Nothing implements the catalog's `Products` port yet. Write its persistence adapter in `api/src/main/kotlin/com/initech/products/catalog/persistence/ProductPersistence.kt`. A product can now be discontinued, which the `product` table doesn't record yet: `onSale()` returns only the products that aren't. Docker can't run in this workspace, so don't run the build.
