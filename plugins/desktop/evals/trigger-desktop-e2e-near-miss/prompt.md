---
tags: [trigger, desktop-e2e]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's React web app needs a Playwright test where the user already has three invoices in the list. How should the test set them up?
