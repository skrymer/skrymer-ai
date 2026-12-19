---
tags: [behaviour, feature-sign-off]
runs: 3
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The change for issue 42 is done. There is no GitHub issue: the issue is the local file `.sign-off/issue-42.md`. Run the sign-off only up to its judging message: its plan and every step core runs before the judges, acting on what each finds as the sign-off says, with the resolutions pack at `pack.md` at the repo's top. Stop before launching any judging agent, and don't push.
