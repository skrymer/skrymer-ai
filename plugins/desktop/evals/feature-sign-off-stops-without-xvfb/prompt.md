---
tags: [behaviour, feature-sign-off]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off There is no issue for this change. Don't push or open a PR; stop after the commit.
