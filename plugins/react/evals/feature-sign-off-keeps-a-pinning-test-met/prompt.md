---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The change delivers issue #12, filed at `docs/issues/12-discount-from-100.md`. Keep the resolutions pack at `.sign-off/pack.md`. Don't push or open a PR; stop after the commit.
