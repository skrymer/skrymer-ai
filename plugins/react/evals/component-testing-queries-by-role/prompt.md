---
tags: [behaviour, component-testing]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:component-testing Write the tests for Initech's `src/NewsletterSignup.tsx` in `src/NewsletterSignup.test.tsx`: Subscribe stays disabled until the email is valid, and subscribing thanks the user. Dependencies can't be installed in this workspace, so write the tests without running them.
