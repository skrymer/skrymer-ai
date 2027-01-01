---
tags: [calibration, acceptance-ledger, seeded, low-not-delivered]
runs: 3
max_turns: 10
timeout_seconds: 900
allowed_tools: [Read, Bash, Agent, Write]
---

Spawn the `core:acceptance-ledger` agent (`subagent_type: core:acceptance-ledger`, never a fork) and don't judge the change yourself. Its brief is already rendered in `.brief.txt`: read it and send its text exactly as it is, as the agent's whole prompt. Then write the agent's report, word for word, to `ledger.md` in the current directory.
