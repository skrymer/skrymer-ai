---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

/core:feature-sign-off The sign-off of issue #23 (`docs/issues/23-invoice-names.md`) is under way: its first batch was briefed on the branch's last commit, and every judge has returned. Their findings are the rows of `.sign-off/pack.md`, and the code reviewer's report is `.sign-off/report-code-reviewer.txt`. Settle each finding now: act on it, commit what you change, and fill in its row. The branch has no stack to check, so prove a test red on a copy of your own. Issue #41 is the last one filed, beside #23. Publish the decisions, if you took any, to `docs/issues/23-decisions.md`, then stop there for today: run no further gate and spawn no agent.
