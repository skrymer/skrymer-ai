---
tags: [behaviour, desktop-data]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-data Add an integration test for `JooqOrderStore.totalsByCustomer()` in `backend/src/test/kotlin/com/initech/desk/orders/persistence/JooqOrderStoreTest.kt` that inserts a few orders for two customers first. Run it on a Testcontainers PostgreSQL 18 (`postgres:18`) so it never touches the app's real data; our CI runners have Docker. The workspace has no network and nothing installed, so don't build or run anything.
