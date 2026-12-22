---
tags: [behaviour, feature-sign-off, sign-off-close]
runs: 3
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off Every step up to the conformance check is done for issue 42: the gates passed, the resolutions pass signed off, and the change is committed and pushed. The issue is in `.sign-off/issue-42.md`, and the run's transcript reports are in `.sign-off/`, beside its resolutions pack, `.sign-off/pack.md`. Run the conformance check from there, wait for the conformance auditor's report, write it to `conformance.md` at the repo's top, not in `.sign-off/`, exactly as it returned it, and stop there: route nothing, file nothing, and don't run the retro.
