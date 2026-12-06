---
tags: [trigger, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

I'm adding a search box to the contacts page of Initech's React app that filters the contact list as the user types. How should I build it: where does the search text live, how is the filtered list worked out, and how do I test it?
