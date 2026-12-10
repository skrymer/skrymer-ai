---
tags: [behaviour, backend-dev]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-dev Make Initech's customer API listen on port 9090 and cap its database connection pool at 5 connections. Don't run the build.
