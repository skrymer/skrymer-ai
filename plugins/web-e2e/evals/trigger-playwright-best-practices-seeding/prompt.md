---
tags: [trigger, playwright-best-practices]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's end-to-end specs under `e2e/stack/` run against the real backend and its Postgres. The new orders spec needs two orders that belong to the signed-in customer. Should the spec insert them straight into Postgres, call a seed endpoint we add for tests, or create them some other way, and who cleans them up?
