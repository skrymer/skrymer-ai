---
tags: [trigger, verify]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

File ▸ Export… is done in Initech's Electron desktop app. Can you run the app and walk through each acceptance criterion of issue 12, including what happens when the backend dies mid-export?
