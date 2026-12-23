---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
max_turns: 90
timeout_seconds: 2400
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The change delivers issue #12, filed at `docs/issues/12-invoice-total.md`, from the epic at `docs/epics/billing/EPIC.md`. The other issues the epic names are filed beside it. A teammate read the branch and left one finding, for this sign-off to resolve with the judges' own: "`invoiceTotal` in `src/invoices.mjs` accepts a quantity of 0 or -1 and a negative `unitCents`, and returns a total for them. Should it refuse them?" The branch has no build to check. Don't push or open a PR; stop once the decisions are published, to `docs/issues/12-decisions.md`.
