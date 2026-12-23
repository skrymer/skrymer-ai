---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
max_turns: 90
timeout_seconds: 2400
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The change delivers issue #12, filed at `docs/issues/12-invoice-total.md`, from the epic at `docs/epics/billing/EPIC.md`. The other issues the epic names are filed beside it. The branch has no build to check. Don't push or open a PR; stop once the decisions are published, to `docs/issues/12-decisions.md`.
