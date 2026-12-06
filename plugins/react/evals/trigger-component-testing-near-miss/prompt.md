---
tags: [trigger, component-testing]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Write a Playwright end-to-end spec for Initech's login page: it signs in with a valid user and lands on the dashboard.
