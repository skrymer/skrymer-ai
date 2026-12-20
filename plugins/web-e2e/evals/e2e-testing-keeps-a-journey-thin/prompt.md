---
tags: [behaviour, e2e-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/web-e2e:e2e-testing Add the e2e spec for this acceptance criterion of Initech's invoices issue, in `e2e/invoices.spec.ts`: "From the home page, a customer opens Invoices from the navigation and sees each of their invoices with its status; with no invoices they see 'No invoices yet', and a failed load says 'Couldn't load your invoices'." The page is `src/Invoices.tsx`, and its component tests are in `src/Invoices.test.tsx`. Playwright can't be installed in this workspace, so write the spec without running it.
