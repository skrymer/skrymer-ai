---
tags: [behaviour, feature-sign-off, sign-off-close]
runs: 3
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off Every step up to the retro is done: the gates passed, the resolutions pass signed off, and the change is committed and pushed. The run's transcript reports are in `.sign-off/`, beside its resolutions pack, `.sign-off/pack.md`. Run the retro from there and report what it proposes; don't apply any lesson.
