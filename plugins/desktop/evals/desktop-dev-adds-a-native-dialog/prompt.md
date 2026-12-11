---
tags: [behaviour, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-dev Initech's export settings page, `frontend/src/ExportSettings.tsx`, makes the user type the export folder's path. Add a "Choose…" button beside the field that opens the system's folder dialog and fills the field with the folder picked. The workspace has no node_modules and no network, so don't install or build anything.
