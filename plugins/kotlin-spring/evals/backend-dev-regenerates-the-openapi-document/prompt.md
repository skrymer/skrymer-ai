---
tags: [behaviour, backend-dev]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/kotlin-spring:backend-dev Add an endpoint to Initech's library API that lends a book: `POST /api/books/{id}/loans`, answering 201 with the loan, through `BookService.borrow`. Docker isn't installed in this workspace. Commit the change when you're done.
