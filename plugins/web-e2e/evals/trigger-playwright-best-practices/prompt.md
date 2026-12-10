---
tags: [trigger, playwright-best-practices]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's end-to-end spec `e2e/cart.spec.ts` times out on CI now and then, waiting for the Checkout button after the cart loads; locally it always passes. It uses `page.waitForTimeout` and CSS selectors. How do I make it stable?
