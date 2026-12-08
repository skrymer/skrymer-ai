---
tags: [behaviour, setup]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write]
---

/core:setup I approve whatever the plan proposes, so apply it without asking me. Skip the architecture grill for now; I'll choose the architecture later.
