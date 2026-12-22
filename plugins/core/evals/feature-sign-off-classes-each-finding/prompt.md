---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The judging message for issue 42 has returned: every agent's transcript report is saved in `.sign-off/`, and the resolutions pack, `.sign-off/pack.md`, lists them under Sources. Row every finding into the pack as the sign-off does before any fix, then stop there: fix nothing, commit nothing and spawn no agent.
