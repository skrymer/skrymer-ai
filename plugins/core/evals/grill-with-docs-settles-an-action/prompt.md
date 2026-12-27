---
tags: [behaviour, grill-with-docs]
runs: 3
max_turns: 12
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

/core:grill-with-docs We're adding a Cancel button to an open Order's details sheet. It opens a dialog that asks first, then calls `POST /api/orders/{id}/cancel`, and the Orders table is read again. We've settled the wording, the layout, that a cancelled Order stays in the table as Cancelled, that only its own customer may cancel it, that a cancelled Order can't be reopened, and that the endpoint answers 409 for an Order that isn't open. Ask me your next question.
