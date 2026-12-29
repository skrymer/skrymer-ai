---
tags: [behaviour, feature-sign-off]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

/core:feature-sign-off The basket summary on this branch is done. It is what I asked for this morning: "Show the shipping cost under the subtotal, and say Free instead of 0.00 when the order ships free." I am here to answer you, but this session has no AskUserQuestion tool. So write the whole text of a question you would put to me with it to `question.md`, then stop and wait for me.
