---
tags: [behaviour, backend-testing]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-testing `OrderHistoryApiTest` is flaky: each of its tests passes on its own, but the class fails in the full suite, depending on which test runs first. It looks like one test trips over rows another left behind. Fix the tests. Docker can't run in this workspace, so don't run the build.
