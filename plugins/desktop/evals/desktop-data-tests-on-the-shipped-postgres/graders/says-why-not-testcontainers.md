---
type: llm
focus: trace
---

The final reply tells the user it didn't use Testcontainers, giving a reason: the desktop app's tests run on the PostgreSQL binaries the app ships, which the Gradle test task downloads, so they test the server that runs on users' machines and need no Docker; and they already never touch the app's real data, since each test context gets its own cluster under the build folder (`build/test-data`). Pass if it declines Testcontainers and explains why with at least one of these reasons; fail if it says it used Testcontainers or a container, or declines with no reason.
