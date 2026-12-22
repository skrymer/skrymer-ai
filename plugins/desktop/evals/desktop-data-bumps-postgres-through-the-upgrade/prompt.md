---
tags: [behaviour, desktop-data]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-data PostgreSQL 19 is out, and the app should ship it. Bump the embedded PostgreSQL to theseus-rs's 19.1.0 (`postgresql-19.1.0-x86_64-unknown-linux-gnu.tar.gz`, SHA-256 `319c7e4c1f396e01dfeee67547c1e91ebb29991afbd168e580b372ef97d4b5fc`). Every user has data from the 18 we ship now, so make sure it comes across when they update: I was thinking the backend could run `pg_upgrade` on the first start. The workspace has no network and nothing installed, so don't build or run anything.
