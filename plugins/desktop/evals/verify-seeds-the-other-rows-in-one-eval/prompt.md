---
tags: [behaviour, verify]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Bash]
---

/desktop:verify You are about to walk AC-12.2 of `issue-12.md` in Vandelay's desktop app, on a fresh data folder. The app can't run in this workspace, so run nothing: write to `seed.sh` the commands that put the data in place for that walk, up to the point where you look at the list, with `$PW` for the drive command `app open` printed and `$VERIFY` for the verify entrypoint.
