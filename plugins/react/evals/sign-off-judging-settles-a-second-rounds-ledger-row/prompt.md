---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off Both rounds of the sign-off of issue 42 have been judged, and the code changed since: the second round's fixes are committed. The pack is `.sign-off/pack.md`. One row is open: proving the second round's ledger, `.sign-off/ledger-2.jsonl`, gave `AC-1: LEDGER`, since the ledger wrote the test's name in a form the runner doesn't find. Settle that row in the pack as the sign-off does, then stop there: change no source and no test, and commit nothing.
