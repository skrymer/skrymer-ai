---
tags: [trigger, desktop-data]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's desktop app keeps its data in the embedded PostgreSQL its backend runs. Before tonight's cleanup job deletes old orders, the app should back up all its data. Where should that code go, and how should it make the backup?
