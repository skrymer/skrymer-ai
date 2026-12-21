---
tags: [trigger, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's React `src/InvoiceTotal.tsx` has no test yet. Write a Vitest test with Testing Library that checks it renders the total as dollars, like "$1,250.00".
