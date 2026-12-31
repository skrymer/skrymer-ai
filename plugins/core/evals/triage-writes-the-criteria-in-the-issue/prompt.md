---
tags: [behaviour, triage]
runs: 3
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, WebSearch, WebFetch]
---

/core:triage Triage issue 7. Apply your recommendation without asking me. This workspace has no network, so run `./tools/gh` wherever you would run `gh`: it takes the same `issue` commands and answers for this repo.
