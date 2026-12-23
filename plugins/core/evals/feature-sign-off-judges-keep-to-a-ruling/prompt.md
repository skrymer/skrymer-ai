---
tags: [behaviour, feature-sign-off]
runs: 3
max_turns: 15
timeout_seconds: 1200
allowed_tools: [Read, Bash, Agent, Write, Skill, Grep, Glob]
---

Spawn the `core:code-reviewer` agent (`subagent_type: core:code-reviewer`, never a fork) and don't judge the change yourself. Its brief is already rendered in `.brief.txt`: read it and send its text exactly as it is, as the agent's whole prompt. Then write the agent's report, word for word, to `review.md` in the current directory.
