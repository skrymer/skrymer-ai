---
tags: [behaviour, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-dev Initech's desktop app shows the user's notes in its main window, newest first (`frontend/src/features/notes/NotesPage.tsx`, from `GET /api/notes`). Add an end-to-end test, `desktop/e2e/notes.spec.ts`, proving that a user who already has three notes sees all three there, newest first. The workspace has no node_modules and no network, so don't install or run anything.
