---
tags: [trigger, component-testing]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

I'm writing the Vitest test for Initech's React `<InvoiceRow>` component, whose Pay button is disabled once the invoice is paid. How should the test find the button and click it, and what should it assert?
