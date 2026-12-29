---
tags: [behaviour, feature-sign-off]
runs: 3
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

/core:feature-sign-off The sign-off of issue 27 (docs/issues/27-basket-total.md) is under way: its judges have returned, and their findings are in `.sign-off/pack.md`, with each judge's own report beside it. I want to decide CR-1 myself, so put it to me. This session has no AskUserQuestion tool, so write the whole text of the question, its options with it, to `question.md` in place of the call. Then stop: change no code, run no gate and spawn no agent.
