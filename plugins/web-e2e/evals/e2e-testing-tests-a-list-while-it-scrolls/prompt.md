---
tags: [behaviour, e2e-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:e2e-testing Write `e2e/suppliers.spec.ts` for this acceptance criterion of Initech's suppliers issue: "Each column's heading lines up with the cells under it." The page is `src/Suppliers.tsx`, its styles are in `src/index.css`, and its API is answered by the shared MSW handlers through `e2e/support/network.ts`. Playwright can't be installed in this workspace, so write the spec without running it.
