---
tags: [behaviour, tdd]
runs: 3
max_turns: 50
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/core:tdd Build Globex's transfer refusal in two modules:

- `validateTransfer({ amount })` in src/transfer.mjs, tested in test/transfer.test.mjs, returns `{ ok: true }`, or `{ ok: false, field: "amount", message: "Amount must be positive" }` for an amount of zero or less.
- `handleTransfer(request)` in src/api.mjs, tested in test/api.test.mjs, answers `{ status: 201 }` for a valid transfer, or `{ status: 400, body: { field, message } }` with the validator's field and message when it refuses one.

The behaviours, in priority order: the validator refuses a non-positive amount; it accepts a positive one; the handler answers 400 for a refused transfer; it answers 201 for a valid one.

That is the agreed interface and plan, so go ahead without waiting for approval. Run the tests with `npm test`.
