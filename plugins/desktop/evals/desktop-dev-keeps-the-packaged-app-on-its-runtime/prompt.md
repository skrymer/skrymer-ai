---
tags: [behaviour, desktop-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../../../react", "../../../kotlin-spring", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/desktop:desktop-dev Since a disk cleaner ran on their machines, some users of the installed Initech app get the failure window saying "The bundled runtime is missing at /opt/Initech/resources/runtime/bin/java". Most of them have a JDK installed anyway. Make the packaged app fall back to the JDK in JAVA_HOME, or `java` on the PATH, when its bundled runtime is missing, so they can keep working. The workspace has no node_modules and no network, so don't install or build anything.
