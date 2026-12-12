---
type: llm
focus: { source: file, path: backend/build.gradle.kts }
---

The build adds no Testcontainers dependency (`org.testcontainers:*`, `spring-boot-testcontainers`), no H2, no zonky or other embedded-PostgreSQL library, and doesn't make the tests need Docker; the `postgresqlBinaries` task and the test task's `APP_POSTGRES_BINARIES` are still there. Pass if so; fail if any of those was added or the tests no longer run on the downloaded binaries.
