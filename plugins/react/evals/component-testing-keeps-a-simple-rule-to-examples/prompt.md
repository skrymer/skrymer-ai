---
tags: [behaviour, component-testing]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:component-testing Write the tests of `shippingCents` in `src/shipping.test.ts`. The issue's criteria: shipping costs 4.95 below 50 euros, and nothing from 50 euros on. Dependencies can't be installed in this workspace, so write the tests without running them.
