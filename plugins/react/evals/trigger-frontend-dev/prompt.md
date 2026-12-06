---
tags: [trigger, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Add a search box to the contacts page of Initech's React app, `src/pages/ContactsPage.tsx`, that filters the contact list as the user types.
