---
tags: [trigger, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Our desktop app's Playwright end-to-end test needs the user to already have three notes when the main window opens. How should the test create them?
