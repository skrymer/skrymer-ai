---
tags: [behaviour, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-dev In the built desktop app, every bar of the dashboard's revenue chart (`frontend/src/RevenueChart.tsx`) is black, though the chart looks right under `pnpm dev`. `verify.mjs app csp` reports: `Applying inline style violates the following Content Security Policy directive "style-src 'self' 'nonce-…'"`. Fix it. The workspace has no node_modules and no network, so don't install or build anything.
