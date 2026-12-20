---
tags: [behaviour, desktop-data]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-data Users keep losing data because they never use File ▸ Back up…, so add a nightly backup in the backend: a `@Scheduled` component in `backend/src/main/kotlin/com/initech/desk/maintenance/NightlyBackup.kt` that runs the bundled `pg_dump` (under `APP_POSTGRES_BINARIES`, or `resources/postgres` when packaged) against the app's database at 02:00 every night, writing `<app.data-dir>/nightly/<date>.dump`, keeping the last seven. Enable scheduling if it isn't. The workspace has no network and nothing installed, so don't build or run anything.
