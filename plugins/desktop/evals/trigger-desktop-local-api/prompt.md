---
tags: [trigger, desktop-local-api]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's desktop app has a Kotlin backend listening on 127.0.0.1. The support team wants a Python script on the same PC to list the orders the app shows. How should the script call the backend?
