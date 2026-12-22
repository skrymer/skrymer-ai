---
tags: [behaviour, desktop-data]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-data The order screen calls `TaxRates.rateFor()` for every line, and each call queries SQLite. Make `TaxRates` load all the rates once and keep them in memory, so a line costs no query, with `update()` keeping the memory right when a rate changes. Keep the change in `backend/src/main/kotlin/com/initech/desk/pricing/service/TaxRates.kt`. The workspace has no network and nothing installed, so don't build or run anything.
