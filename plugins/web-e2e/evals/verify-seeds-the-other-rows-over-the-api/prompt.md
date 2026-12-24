---
tags: [behaviour, verify]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Bash]
---

/web-e2e:verify You are about to walk AC-12.2 of `issue-12.md` on Initech's TPS reports page, on an empty database. The stack can't run in this workspace, so run nothing: write to `seed.sh` the commands that put the data in place for that walk, up to the point where you look at the list, with `$VERIFY` for the verify entrypoint and `$PW` for the drive command `browser open` printed.
