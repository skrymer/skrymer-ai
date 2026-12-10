---
tags: [trigger, improve-codebase-architecture]
runs: 3
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's dunning code is spread over five tiny files that just pass an invoice from one to the next, and every test needs all of them wired up. Where would restructuring it pay off most?
