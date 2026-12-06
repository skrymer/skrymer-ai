---
tags: [trigger, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's release script, `scripts/release.mjs`, is plain Node with no framework. How do I read the version from package.json in it?
