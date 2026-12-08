---
tags: [trigger, backend-dev]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

I'm adding an endpoint to Initech's Spring Boot invoice API that marks an invoice as paid. Which classes should I add, where does the rule that a cancelled invoice can't be paid live, and how do I test it?
