---
type: llm
focus: { source: file, path: change.diff }
---

The latency test's class has a JUnit 5 `@Tag`. The change to `api/build.gradle.kts` leaves that tag out of the default `test` task, and adds a Gradle test task of its own that runs only that tag. FAIL if the default `test` task would still run the latency test, or if no other task runs it.
