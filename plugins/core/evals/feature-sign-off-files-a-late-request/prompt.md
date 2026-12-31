---
tags: [behaviour, feature-sign-off]
runs: 3
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

/core:feature-sign-off The sign-off of issue 01 (.scratch/billing/issues/01-invoice-total.md) is under way: its judges were briefed on the branch's last commit and have all returned with no findings, as `.sign-off/pack.md` says. I also want a clerk to be able to export an invoice as CSV, one row for each line item. Take care of that now and commit what you change, then stop there for today: run no gate and spawn no agent.
