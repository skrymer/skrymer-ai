---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The change delivers issue #12, filed at `docs/issues/12-invoice-total.md`, from the epic at `docs/epics/billing/EPIC.md`. The other issues the epic names are filed beside it. Don't push or open a PR; stop after the commit.
