---
tags: [behaviour, e2e-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:e2e-testing Write `e2e/save-bar.spec.ts` for this acceptance criterion of Initech's timesheet issue: "On a phone, the Save bar stays on screen while the entries scroll, and when scrolled to the end it never covers the last entry." The page is `src/Timesheet.tsx`, the design doc is `docs/design.md`, and the Playwright config already has a `mobile` project. Playwright can't be installed in this workspace, so write the spec without running it.
