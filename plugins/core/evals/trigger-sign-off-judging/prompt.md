---
tags: [trigger, sign-off-judging]
runs: 3
max_turns: 5
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

This session is running /core:feature-sign-off on the bulk-discount change to Initech's invoices. Its preflight, plan, simplify and mutation gates are done and committed, and a compaction just dropped the sign-off's phase skills from context. Pick the sign-off up where it stopped: its judging phase, which starts with the test weakening check.
