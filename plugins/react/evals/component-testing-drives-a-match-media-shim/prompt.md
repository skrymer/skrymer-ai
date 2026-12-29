---
tags: [behaviour, component-testing]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:component-testing The order list shows cards in a narrow window since this week, and `src/OrderList.test.tsx` has crashed since then with `window.matchMedia is not a function`. Fix the tests. Dependencies can't be installed in this workspace, so you can't run them.
