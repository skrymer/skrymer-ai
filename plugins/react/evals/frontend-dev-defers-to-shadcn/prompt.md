---
tags: [behaviour, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 25
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:frontend-dev Initech's "Delete contact" button in `src/ContactCard.tsx` deletes straight away. Make it ask the user to confirm first. Dependencies can't be installed in this workspace and there is no network, so write the code without running it.
