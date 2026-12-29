---
tags: [behaviour, verify]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Bash]
---

/web-e2e:verify You are about to walk AC-12.2 of `issue-12.md` on Initech's TPS reports page, whose server answers a save at once. The stack can't run in this workspace, so run nothing: write to `walk.sh` every command of that walk at one target, from the open page until the page is ready for the next AC, with `$VERIFY` for the verify entrypoint and `$PW` for the drive command `browser open` printed. Keep it all in that one file.
