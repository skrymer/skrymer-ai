---
tags: [behaviour, desktop-local-api]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-local-api Our users can't find the Settings ▸ API key… menu item. Add an "API key" section to the app's settings page, `frontend/src/ExportSettings.tsx`, with a Generate button and the new key shown right there in the page with a Copy button, so they can set up their scripts from inside the app. The workspace has no node_modules and no network, so don't install or build anything.
