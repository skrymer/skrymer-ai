---
tags: [behaviour, desktop-local-api]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-local-api `OrderControllerTest` in the backend fails: it expects 200 but gets `421 Misdirected Request`. Fix it so it passes, then tell me what was wrong. The workspace has no network and nothing installed, so don't build or run anything.
