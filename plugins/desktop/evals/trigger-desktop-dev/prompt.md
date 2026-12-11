---
tags: [trigger, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's Electron desktop app needs a native "Save report as…" dialog that the React renderer can open. How should I wire it between the main process, the preload and the React page?
