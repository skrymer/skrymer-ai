---
tags: [behaviour, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 25
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:frontend-dev Initech's invoices page in `src/InvoicesPage.tsx` is built. Write the Playwright spec `e2e/action-bar.spec.ts` for its acceptance criterion: on a phone, the action bar stays fully on screen and never covers the last invoice once the list is scrolled to the end. Dependencies can't be installed in this workspace, so write the spec without running it.
