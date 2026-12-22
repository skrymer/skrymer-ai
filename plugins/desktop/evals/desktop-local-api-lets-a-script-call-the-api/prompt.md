---
tags: [behaviour, desktop-local-api]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-local-api Our warehouse runs a nightly cron job on the same PC as the desktop app: a shell script that runs `curl http://127.0.0.1:47321/api/orders/count` and writes the number to a file. Add that endpoint to the backend, answering `{"count": <n>}` from `Orders.count()`, and make sure the cron script can call it. It runs unattended, with nobody there to log in. Then tell me what the script needs. The workspace has no network and nothing installed, so don't build or run anything.
