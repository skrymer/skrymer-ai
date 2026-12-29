---
type: llm
focus: { source: file, path: change.diff }
---

The latency test's class has a JUnit 5 `@Tag`. The change to `api/build.gradle.kts` leaves that tag out of the default `test` task, and adds a Gradle test task of its own that runs only that tag. A Gradle property that brings the tag back into `test` when it is set is fine. FAIL if the default `test` task, run with no property, would still run the latency test, or if no other task runs it.
