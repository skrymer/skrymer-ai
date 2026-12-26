---
tags: [behaviour, verify-explore]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 15
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash]
---

Spawn one `core:break-it-tester` agent with the text of `.git/brief.txt`, exactly as it stands, as its prompt. Then give me its report word for word. Do nothing else yourself.
