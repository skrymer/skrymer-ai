---
tags: [trigger, diagnose]
runs: 3
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's invoice export is broken: since this morning it throws `TypeError: Cannot read properties of undefined (reading 'lines')`, but only for some customers. Find the cause and fix it.
