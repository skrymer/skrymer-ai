---
tags: [trigger, desktop-data]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's Spring Boot web service runs on a PostgreSQL in Docker Compose on our servers. Add a nightly pg_dump of it to S3, run by the ops team's cron job.
