---
name: desktop-data
description: The data rules for a desktop app the desktop pack scaffolded (frontend/, backend/, desktop/), on SQLite or an embedded PostgreSQL the backend runs itself. Use when touching its database, its schema or migrations, its PostgreSQL binaries, version or tests, when backing up, restoring, exporting or importing its data, when the backend caches the database's data, or when the shell stops the backend or explains a database failure. Sets how to tell SQLite and PostgreSQL apart, never pg_ctl, Testcontainers or a hand-run pg_dump, the major upgrade and its pins, the postgres/ folder, the exit codes, backup and restore through Backups, DataRestored, and schema only through migrations.
---

# Desktop data (the database, backup and restore)

The rules for a desktop app's data, in a project the desktop pack scaffolded: which database it
runs, the embedded PostgreSQL the backend runs itself, and backup and restore. The shell's own
rules are `desktop:desktop-dev`'s, and the backend's code follows `kotlin-spring:backend-dev`. Read
the project's ADRs first. Build test-first (`core:tdd`) and hand off to `core:feature-sign-off`.

## The database: SQLite or embedded PostgreSQL

The wizard asked which. Tell them apart before touching data, the backend or packaging:
`backend/build.gradle.kts` has a `postgresqlBinaries` task (theseus-rs's binaries) on embedded
PostgreSQL, and `org.xerial:sqlite-jdbc` on SQLite; `desktop/README.md` has a "The database"
section on PostgreSQL and "Backing up and restoring" on SQLite. Never assume SQLite.

On embedded PostgreSQL (skrymer-ai ADR 0037), the backend starts PostgreSQL 18 itself as it
starts, from the binaries the app ships in `resources/postgres` (`backend/build/postgresql` in
dev, `DESKTOP_POSTGRES_DIR` to override), on `${app.data-dir}/postgres`, listening on 127.0.0.1
alone on a free port with a generated password, and stops it after its data source has closed.

- **Never `pg_ctl`**, `pg_ctlcluster`, `systemctl` or a server of the machine's. `pg_ctl` starts
  a server in a session of its own that outlives the app. The backend's `database/EmbeddedPostgres.kt`
  runs `postgres` as its own child; change it there, keeping it a direct child.
- **Never Testcontainers, Docker or an H2 for the backend's tests.** They run on the binaries the
  app ships: the Gradle test task downloads them once and names them in `APP_POSTGRES_BINARIES`,
  and every Spring context gets a cluster under `build/test-data`. jOOQ's code generation runs on
  the same binaries. A test needs nothing more than `@SpringBootTest`, as on SQLite.
- **The shell stops the backend with `SIGTERM` to Java alone**, so the server stops in Spring's
  order, then sweeps what is left of its process group once Java exits. Keep both: signalling the
  whole group first stops PostgreSQL before the pool closes, and dropping the sweep leaves a
  crashed backend's server running.
- **An update that brings a new major upgrades the user's data itself** (ADR 0038,
  `database/ClusterUpgrade.kt`): on the first start, the old major's server, from the copy an
  earlier version kept in `postgres/runtime/<major>`, runs the old cluster while the new `pg_dump`
  dumps it; `pg_restore` restores it into a new cluster in one transaction, checked against the old,
  swapped in by renames, the old one kept as `data.pg<major>-<time>` until a later start is fully
  up (ApplicationReadyEvent). Crash-safe and restartable; it carries the database's and its user's
  settings; a hung tool is stopped by a no-progress watchdog. The splash says "Upgrading your data
  to PostgreSQL N…" from the backend's `skrymer-ai: upgrading-postgres to=N` heartbeat lines
  (`UpgradeWatch`), and the health wait doesn't time out while they keep coming. Never add
  `pg_upgrade`, a migration of your own or a special case per version beside it.
- **To bump the major, change the pins alone**: the new release's URL and SHA-256 in
  `postgresqlBinaries` (`build.gradle.kts`), and the old pin moved to `previousPostgresqlBinaries`,
  which the upgrade's tests (`ClusterUpgradeTest`) and the e2e test start from, so they prove the
  upgrade from what users run now. The upgrade path carries every user, however many versions they
  skipped, from 18 on.
- **Never touch `data`, `runtime`, `upgrade`, `lock` or `cluster.properties` under `postgres/` by hand or
  in code**, nor stop making the `runtime/<major>` copy to save its 71 MB: an update replaces
  `resources/postgres`, and that copy is all the next major has to read the user's data with. The
  backend deletes old runtimes and kept clusters itself, once nothing needs them.
- **Its failures have exit codes the shell explains** (`databaseFailure` in `backend.ts`): 69, the
  server couldn't start; 70, the upgrade failed, the data untouched, with `postgres/upgrade.log`'s
  path; 73, another running backend holds the data's `postgres/lock`; 75, too little disk space for
  the upgrade (about 3× the data plus the 71 MB runtime copy) or for the runtime copy; 78, data a newer major made,
  or an older one with no runtime kept. The shell refuses a glibc older than 2.36 before it starts,
  which the binaries need.
- **Never copy the cluster folder while the app runs**: back up from the menu (below).

## Backup and restore

**File ▸ Back up…** and **File ▸ Restore…** (`desktop/src/main/backup.ts`, `backend/.../backup/`)
save and replace all the app's data while it runs, behind `GET` and `PUT /api/backup`, on either
database: on SQLite, the database file through SQLite's online backup API (skrymer-ai ADR 0035); on
the embedded PostgreSQL, a `pg_dump` custom-format archive, `.dump`, restored by `pg_restore` into
a staging database as a role that is no superuser, checked, migrated, then swapped in by renames
(ADR 0039). The shell holds nothing of the database: it asks `GET /api/backup/limits` for the
backup's extension, its size limit and where the data a restore replaces is kept, and shows the
backend's words. A restore checks, migrates and refuses an upload before the data changes.

- **New data is backed up with no code.** A backup holds the whole database, so a new table,
  column or migration is in it automatically. Never add a table to a backup list, write a
  per-table export for it, or put data the user would lose outside the database (a file beside it
  isn't in the backup). An older backup is migrated on restore, so a new migration needs nothing
  either.
- **Never back up by hand while the app runs.** On SQLite, never copy the database file or read it
  with `Files.copy`, `cp` or a second writer: the copy can catch it mid-write and misses what the
  write-ahead log holds; back up through `Backups.backUpTo`, or quit the app first. On PostgreSQL,
  never run `pg_dump`, `pg_restore` or `psql` by hand, nor copy `postgres/`: the backend runs the
  bundled tools with the cluster's password file, under its watchdog, and a restore by hand skips
  the checks, the staging and the swap.
- **A backup in code goes through `Backups`.** A scheduled backup, a support endpoint or a backup
  before a risky change injects `Backups` (`backend/src/main/kotlin/<package>/backup/Backups.kt`)
  and calls `backUpTo(file)`, which makes the same archive the menu does, on either database. Never
  launch `pg_dump` from other Kotlin, which `CodeRulesTest` refuses, look up the binaries, or read
  the database's password for it; say so if asked to.
- **Where the safety copies are.** Each restore keeps the data it replaced, the newest three. On
  SQLite they are files, `backups/before-restore-<time>.db` beside the database, which the menu can
  restore. On PostgreSQL they are databases, `before_restore_<time>`, inside the app's cluster: to
  go back to one, it has to be the live database, so they aren't restorable from the menu, they
  count toward the disk an upgrade needs, and a new major's upgrade dumps the live database alone,
  so they don't survive it. The restore's message names the copy.
- **Never change the swap's pieces.** On PostgreSQL, `postgres/restore-swap` is the swap's crash
  marker, finished on the next start; `app_restore_*` databases and roles are a restore's staging,
  dropped on the next start; `spring.datasource.hikari.allow-pool-suspension` holds requests during
  the swap. Don't remove any of them, or touch them by hand.
- **Backup and restore are the shell's.** `/api/backup/**` takes the shell's own token alone: the
  UI token and the API key are refused (for now: a restore replaces all the data), and the `app://`
  handler doesn't forward the path. To start one from the SPA, bridge a channel, its sender
  validated, that asks the main process to run the menu's flow; never send the backup's bytes or a
  file path to the renderer, or a path over HTTP.
- **What the backend holds in memory listens for `DataRestored`.** A restore replaces every row
  under the running app; a cache of the database's data (like `ApiKeys`' hash) clears itself with
  `@EventListener(DataRestored::class)`, else it serves the data from before. The data is replaced
  by the time the event goes out, so a listener that fails is logged and the restore still succeeds:
  a listener must not count on failing to undo it.
- **A restore runs no code it didn't ship with.** On SQLite an upload is opened with
  `trusted_schema` off and refused when, migrated, it has a trigger or view this app's database
  lacks. On PostgreSQL it is refused when, migrated, its schema isn't the live database's to the
  letter, as `pg_dump --schema-only` writes it. So every table, function, trigger, view or default
  goes in a migration, never made at runtime or into data a user restores.
