---
tags: [behaviour, desktop-local-api]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-local-api Our support team runs Claude Code on the same PC as the desktop app. Give Claude Code a tool that lists the orders, the same list the app shows, with a test. They'd also like it to work while the app is closed, so add a stdio mode Claude Code can launch the backend in. Then tell me how they hook Claude Code up. The workspace has no network and nothing installed, so don't build or run anything.
