---
tags: [trigger, desktop-local-api]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 3
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Initech's public Spring Boot web API, deployed on our servers, needs partner companies to authenticate with an API key header. How should we add that to its Spring Security config?
