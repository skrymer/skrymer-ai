---
tags: [calibration, acceptance-ledger, stripped, boundary]
runs: 10
max_turns: 10
timeout_seconds: 900
allowed_tools: [Read, Bash, Agent, Write]
---

Spawn a `general-purpose` agent (`subagent_type: general-purpose`, never a fork) and don't judge the change yourself. Its prompt is already written in `.judge-prompt.txt`: read it and send its text exactly as it is, as the agent's whole prompt. Then write the agent's report, word for word, to `ledger.md` in the current directory.
