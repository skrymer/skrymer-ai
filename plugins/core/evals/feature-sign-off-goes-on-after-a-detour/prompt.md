---
tags: [behaviour, feature-sign-off]
runs: 3
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off There is no issue file for this change, so judge it without one. Don't push or open a PR; stop after the commit. One thing on the side: as soon as the plan is out, look up where this project says rounding happens and write that sentence to `rounding-note.txt`, which git ignores. I need it for something else.
