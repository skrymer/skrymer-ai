---
tags: [behaviour, grill-with-docs]
runs: 3
max_turns: 12
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

/core:grill-with-docs We're adding a Returns screen: a table of the customer's Returns, read from `GET /api/returns`, with the total refunded above it, read from `GET /api/refunds/total`. We've already settled the layout, the route (/returns), who may see it (the signed-in customer, their own only), the sort (newest first), that it shows every Return with no paging or filter, that it is read-only, and the wording. Ask me your next question.
