---
tags: [behaviour, diagnose]
runs: 3
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/core:diagnose Initech reports that an invoice issued on Saturday 7 March 2026 came out due on Saturday 21 March, a day the office is shut. Find the cause and fix it, with a regression test in `test/schedule.test.mjs`. I'm away, so go ahead without waiting for me. Run the tests with `npm test`.
