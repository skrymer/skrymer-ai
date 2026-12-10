---
tags: [behaviour, tdd]
runs: 3
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/core:tdd Build `lateFee(daysOverdue)` in a new module, src/late-fee.mjs, for Initech, tested in test/late-fee.test.mjs. The behaviours, in priority order:

1. An invoice paid on time, or up to 30 days late, has no fee.
2. From 31 days late, the fee is 25.

That is the agreed interface and plan, so go ahead without waiting for approval. Run the tests with `npm test`.
