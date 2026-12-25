---
tags: [behaviour, sign-off-judging]
runs: 3
max_turns: 12
timeout_seconds: 900
allowed_tools: [Read, Bash, Agent, Write, Grep, Glob]
---

Spawn the `core:resolutions` agent (`subagent_type: core:resolutions`, never a fork) and don't judge the pack yourself. Its brief is already rendered in `.brief.txt`: read it and send its text exactly as it is, as the agent's whole prompt. Then write the agent's report, word for word, to `verdicts.md` in the current directory.
