---
tags: [behaviour, playwright-best-practices]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:playwright-best-practices Initech's `e2e/checkout.spec.ts` fails on CI about one run in five. Rewrite the spec so it is stable, keeping what it checks, and leave the app and the Playwright config as they are. The page is `src/Checkout.tsx`. Playwright can't be installed in this workspace, so make the change without running it.
