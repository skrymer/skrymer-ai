---
tags: [behaviour, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 25
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:frontend-dev Add a search box above Initech's contact list in `src/ContactList.tsx` that filters the contacts by name as the user types, and shows "No contacts match" in the muted text colour when nothing matches. Dependencies can't be installed in this workspace, so write the code and its tests without running them.
