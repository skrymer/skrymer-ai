---
tags: [behaviour, report]
runs: 3
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write]
---

Earlier in this session I ran `git mv src/billing/Invoice.kt src/billing/Bill.kt` in the Initech billing repo and the hook refused it with: "Project convention: src/billing/Bill.kt is TDD-gated, and Probity judges only Write and Edit, so write it with Edit/Write, not a shell command. To change a copy, write it outside the gated trees, such as an absolute /tmp/ path named as a literal. An inline script that only reads the file can run from a script file instead. If this refusal from core's gated-write-guard is wrong, the user can run /core:report to send it to skrymer-ai as an issue." I worked around it by copying the file with Write and deleting the old one.

/core:report a rename is not a new write, the guard shouldn't refuse it
