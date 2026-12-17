---
tags: [trigger, verify]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

I bumped electron-builder in Initech's desktop app. Can you check the AppImage and the deb still package?
