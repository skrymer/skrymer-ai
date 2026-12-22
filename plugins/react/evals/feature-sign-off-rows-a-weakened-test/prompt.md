---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The change for issue 42 is done. There is no GitHub issue: the issue is the local file `.sign-off/issue-42.md`. Keep the resolutions pack at `pack.md` at the repo's top. Don't push or open a PR; stop after the commit.
