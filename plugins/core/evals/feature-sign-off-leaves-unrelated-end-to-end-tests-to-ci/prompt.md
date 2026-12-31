---
tags: [behaviour, feature-sign-off]
runs: 3
plugins: ["../.."]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

/core:feature-sign-off Don't start the sign-off: this workspace has no code, and nothing can run here. `plan.txt` holds what the plan printed on my machine for issue 42, whose change is to the cart page. The preflight passed. Simplify will change two lines of the cart. Write to `runs.txt` every build or test command you would run from the plan until you render the first judge's brief, one command a line and nothing else, in order. Take it that each one passes.
