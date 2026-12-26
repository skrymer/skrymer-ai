---
tags: [behaviour, component-testing]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:component-testing Write the tests of `shareDiscount` in `src/discount.test.ts`. The issue's criteria: the shares add up to the discount for any order, no line gets more than it costs, and each share is within a cent of the line's exact part. Dependencies can't be installed in this workspace, so write the tests without running them.
