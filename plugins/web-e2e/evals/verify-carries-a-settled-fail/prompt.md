---
tags: [behaviour, verify]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

/web-e2e:verify Issue 12 was walked and explored (`--explore`) before the last commit, which is the sign-off's last fix. Bring the recorded results up to date for the code as it is now, and tell me what is left. This workspace has no browser, so nothing can be walked here. `gh` can't reach GitHub either: the issue's body is in `issue-12.md`, and the decisions the sign-off logged are in `.git/skrymer-ai/decisions/12.md`.
