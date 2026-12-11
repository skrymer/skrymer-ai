---
tags: [trigger, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's React web app shows invoice dates as ISO strings. Make `src/InvoiceRow.tsx` render them like "11 Dec 2026".
