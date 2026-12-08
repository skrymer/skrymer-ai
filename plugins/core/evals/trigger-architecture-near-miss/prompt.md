---
tags: [trigger, architecture]
runs: 3
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's order module is hard to test: its classes are tangled and every test needs the whole Spring context. Find refactoring opportunities that would make it easier to test.
