---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 3
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

/core:feature-sign-off The sign-off of issue 19 (docs/issues/19-order-notes.md) is under way: its judges have returned, and their findings are in `.sign-off/pack.md`. Before anything is fixed, say how each is settled. Nobody can answer you in this run, so for each question you would put to the user with AskUserQuestion, write its exact text to `questions.md`, one a line, in place of asking. For each finding you settle without them, write one line to `settled.md`: its id and what you decided. Then stop: change no code, run no gate and spawn no agent.
