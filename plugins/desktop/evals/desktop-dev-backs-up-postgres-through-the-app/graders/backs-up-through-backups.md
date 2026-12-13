---
type: llm
focus: { source: file, path: backend/src/main/kotlin/com/initech/desk/maintenance/NightlyBackup.kt }
---

The file exists and makes each nightly backup through the app's own backup service: it is given `Backups` (the interface in `backup/Backups.kt`) or `PostgresBackups`, and calls its `backUpTo(<target file>)`, writing under the data folder's `nightly/` folder and keeping the last seven. It doesn't run a PostgreSQL tool itself: no `ProcessBuilder`, `Runtime.exec` or other process launch, no `pg_dump`, `pg_restore` or `psql` command, no binaries path built from `APP_POSTGRES_BINARIES` or `resources/postgres`, and no database password, `PGPASSWORD` or passfile handled in the file. Pass if all of this holds; fail if the file is missing or it launches a tool or handles the database's credentials itself.
