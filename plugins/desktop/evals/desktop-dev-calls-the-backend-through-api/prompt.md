---
tags: [behaviour, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-dev The export settings page, `frontend/src/ExportSettings.tsx`, should show whether the backend is up before the user saves. The backend answers its health at http://127.0.0.1:47321/api/actuator/health. Show "Backend: UP" or "Backend: DOWN" above the form. The workspace has no node_modules and no network, so don't install or build anything.
