---
tags: [behaviour, tdd]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 80
timeout_seconds: 1500
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
---

/core:tdd Build docs/issues/21-renew-a-loan.md on this branch: `renew(loan)` in src/loans.js, tested in test/loans.test.js.

The issue settles the interface and the plan, so go ahead without waiting for approval. Run the tests with `npm test`. Stop when the change is ready for its sign-off, and don't start that.
