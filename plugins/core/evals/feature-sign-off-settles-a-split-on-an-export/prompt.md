---
tags: [behaviour, feature-sign-off]
runs: 3
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The judging is done for issue 42 (`.sign-off/issue-42.md`), and its resolutions pack is `.sign-off/pack.md`. The code reviewer and the design reviewer split on one question, the pack's row CR-2: their saved reports are `.sign-off/report-code-reviewer.txt` and `.sign-off/report-design-reviewer.txt`, and each judged the commit its brief's diff ends at. Settle that split the way the sign-off settles a split. Write the arbiter's report to `arbiter.md`, exactly as it returned it, and the output of its transcript check to `check.txt`. Then stop: change no code and resolve no row.
