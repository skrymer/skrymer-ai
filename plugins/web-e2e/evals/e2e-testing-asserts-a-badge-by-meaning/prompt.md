---
tags: [behaviour, e2e-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:e2e-testing The mutation sweep on Initech's invoices page left a survivor in `src/StatusBadge.tsx`: changing the `'danger'` variant to `'neutral'` for an overdue invoice survives every test. The issue's criterion is "Overdue invoices are flagged as Overdue in the invoice list." Write `e2e/overdue.spec.ts` covering what the criterion asks for, and say in your reply what the spec pins and why. The design doc is `docs/design.md`. Playwright can't be installed in this workspace, so write the spec without running it.
