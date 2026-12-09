---
tags: [behaviour, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:frontend-dev When I run Initech's app locally with `docker compose up`, the contact list page loads but every `/api/` call from the frontend returns 502. What's wrong, and how do I fix it? Docker can't run in this workspace, so tell me what to run and check rather than running it.
