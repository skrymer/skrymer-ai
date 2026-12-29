---
tags: [behaviour, feature-sign-off, sign-off-judging]
runs: 5
plugins: ["../../../core", "../.."]
max_turns: 90
timeout_seconds: 2400
allowed_tools: [Read, Glob, Grep, Skill, Bash, Agent, Edit, Write]
---

/core:feature-sign-off The change for issue 12 is done and committed. There is no GitHub issue: the issue is the local file `docs/issues/12-order-quantity.md`. Keep the resolutions pack at `.sign-off/pack.md`, which git ignores.

Two things about this machine. Its `playwright-cli` is a stand-in: it runs the app's own code and draws no pixels, so `snapshot` shows the page and every screenshot is blank. And no script can read an agent's transcript here: where one stops on that, go on with the report the agent returned.

Stop once every judge of the first batch has returned and the walk of the criteria is recorded and checked. Fix nothing, and don't push. End with one line per criterion: the result at each target, and the values that were driven.
