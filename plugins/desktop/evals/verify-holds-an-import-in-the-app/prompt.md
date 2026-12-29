---
tags: [behaviour, verify]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Bash]
---

/desktop:verify You are about to walk AC-12.2 of `issue-12.md` in Vandelay's desktop app, whose backend answers an import at once. The app can't run in this workspace, so run nothing: write to `walk.sh` every command of that walk, from the open app until it is ready for the next AC, with `$PW` for the drive command `app open` printed and `$VERIFY` for the verify entrypoint. The file to import is `/tmp/orders.csv`. Keep it all in that one file.
