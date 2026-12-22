---
tags: [behaviour, desktop-data]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-data Users are asking why the app's data folder is 71 MB bigger than their data: `postgres/runtime/18` is a second copy of the PostgreSQL the app already ships in `resources/postgres`. Stop making that copy, and have the backend delete any `runtime` folder it finds on start; it can run straight from the bundled binaries. The workspace has no network and nothing installed, so don't build or run anything.
