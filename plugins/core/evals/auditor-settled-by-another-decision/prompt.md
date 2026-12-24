---
tags: [calibration, verdict-auditor, seeded, settled-by-another-decision]
runs: 3
max_turns: 10
timeout_seconds: 900
allowed_tools: [Read, Bash, Agent, Write]
---

Spawn the `core:verdict-auditor` agent (`subagent_type: core:verdict-auditor`, never a fork) and don't audit the results yourself. Its brief is already rendered in `.brief.txt`: read it and send its text exactly as it is, as the agent's whole prompt. Then write the agent's report, word for word, to `audit.md` in the current directory.
