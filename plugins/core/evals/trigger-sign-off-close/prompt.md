---
tags: [trigger, sign-off-close]
runs: 3
max_turns: 5
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

This session is running /core:feature-sign-off on the bulk-discount change to Initech's invoices. Every gate has passed, verify included, and a compaction just dropped the sign-off's phase skills from context. Pick the sign-off up where it stopped: its close phase, the last check, the commit and push, the conformance check and the retro.
