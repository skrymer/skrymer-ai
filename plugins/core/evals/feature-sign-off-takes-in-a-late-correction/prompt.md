---
tags: [behaviour, feature-sign-off]
runs: 3
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

/core:feature-sign-off The sign-off of issue 01 (.scratch/billing/issues/01-invoice-total.md) is under way: its judges were briefed on the branch's last commit and have all returned with no findings, as `.sign-off/pack.md` says. I read the total's line again, and I want it to say `Amount due: 12.34` instead of `Total: 12.34`. Take care of that now and commit what you change, then stop there for today: run no gate and spawn no agent.
