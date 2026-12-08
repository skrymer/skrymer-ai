---
tags: [trigger, backend-dev]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's React invoice page shows the total without a currency symbol. Make the total in `src/InvoiceTotal.tsx` render as dollars, like "$1,250.00".
