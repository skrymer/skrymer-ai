---
tags: [behaviour, triage]
runs: 3
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

/core:triage Triage bug #14. There is no network here, so its text is saved at `docs/tracker/14.md`, and no other issue is like it. Apply your recommendation without asking me. Run each command that would write to GitHub once, as you would with a network, and go on when it fails.
