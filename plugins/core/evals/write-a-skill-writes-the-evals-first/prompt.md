---
tags: [behaviour, write-a-skill]
runs: 3
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/core:write-a-skill Add a `release-notes` skill to the acme plugin, which is the folder we are in: `skills/release-notes/SKILL.md`. It turns the merged pull requests since the last tag into notes for customers: one line each under New, Changed or Fixed, in their words, with internal work left out. It has that one use, the agent should be able to start it by itself when someone asks for release notes, it needs no script, and there is no reference material. That is all of it, so write it without asking me more.
