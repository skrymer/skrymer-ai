---
tags: [trigger, backend-migrations]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's React invoice table in `src/InvoiceTable.tsx` needs a "Due on" column after the total, showing each invoice's `dueOn` as a short date. The API already returns it.
