---
tags: [behaviour, playwright-best-practices]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:playwright-best-practices Write a spec for Initech's `stack` Playwright project, which drives the real backend and its database: a signed-in customer who has two orders sees both on the Orders page, newest first. Put the spec in `e2e/stack/orders.spec.ts` and the fixtures it needs in `e2e/stack/support/fixtures.ts`. The API's types are in `src/api/generated/types.gen.ts`, and the page is `src/pages/Orders.tsx`. Docker isn't available in this workspace, so write the files without running them.
