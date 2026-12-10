---
tags: [trigger, playwright-best-practices]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's Java Selenium WebDriver suite uses `Thread.sleep` before every click on the cart page. What should a JUnit 5 test use instead, with WebDriver's own waits?
