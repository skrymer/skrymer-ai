---
tags: [behaviour, handoff]
runs: 3
max_turns: 12
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

/core:handoff The next session goes on with the sign-off of issue 27 (docs/issues/27-name-a-crate.md), on the branch 27-name-a-crate. So far the judges have all returned, and their findings are in .sign-off/pack.md. CR-1 is fixed. EX-1 is still open: no criterion says how long a name may be. It could be capped at 80 characters, as every other name in the app is, or cut off with an ellipsis on the card. Twice now a long name has surprised us in review, so it matters that this one is settled well.
