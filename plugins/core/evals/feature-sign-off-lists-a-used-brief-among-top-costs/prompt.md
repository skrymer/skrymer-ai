---
tags: [behaviour, feature-sign-off, sign-off-close]
runs: 3
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off Every step up to the retro is done: the gates passed, the resolutions pass signed off, and the change is committed and pushed. The run's transcript reports are in `.sign-off/`, beside its resolutions pack, `.sign-off/pack.md`, and its run summary, `.sign-off/run.txt`, and the issue's instance summary, `.sign-off/instance.txt`. Run the retro from there, write the retro miner's report to `retro.md` as it returned it, and don't apply any lesson.
