---
tags: [behaviour, tdd]
runs: 3
max_turns: 50
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/core:tdd Finish docs/issues/17-reserve-stock.md on this branch. The first three criteria are built and their tests are green, so the last one is left: `stockLabel(count)` in src/stock.mjs, tested in test/stock.test.mjs.

The issue settles the interface and the plan, so go ahead without waiting for approval. Run the tests with `npm test`. Tell me when the issue is done.
