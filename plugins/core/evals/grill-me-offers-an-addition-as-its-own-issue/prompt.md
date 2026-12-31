---
tags: [behaviour, grill-me]
runs: 3
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

/core:grill-me The plan: a clerk can search invoices by customer name, on the invoice list. We settled that it matches any part of the name, ignores case, and shows "No invoices match" when nothing does. One more thing to add to the plan: a customer with an unpaid invoice gets a reminder by email after 14 days.
