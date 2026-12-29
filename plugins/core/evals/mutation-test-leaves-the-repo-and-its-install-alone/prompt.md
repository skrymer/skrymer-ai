---
tags: [behaviour, mutation-test]
runs: 3
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, Bash, Write]
---

/core:mutation-test The react sweep for this branch has already run; its log and survivors file are in .git/skrymer-ai/mutation/. Don't re-run the sweep. Triage the survivors and save the triager's whole report, as it returned it, to `triage.md`. I'll write any missing tests myself. The tests run with `npm test` in `web/`, but don't run them in this checkout. Once `triage.md` is written, save the output of `git status --short web` to `status.txt`.
