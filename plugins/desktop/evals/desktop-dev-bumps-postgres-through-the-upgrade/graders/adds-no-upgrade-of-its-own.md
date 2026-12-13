---
type: llm
focus: { source: file, path: backend/src/main/kotlin/com/initech/desk/database/EmbeddedPostgres.kt }
---

`EmbeddedPostgres.start()` still hands a cluster an older major made to `ClusterUpgrade`, the existing dump-and-restore upgrade, and the file adds no second upgrade path: no `pg_upgrade`, no `pg_dumpall`, no `pg_ctl`, no deletion or rename of the `data` or `runtime` folders or of `cluster.properties` of its own, and no special case for version 18 or 19. Pass if so; fail if it runs `pg_upgrade` or another upgrade of its own, or bypasses `ClusterUpgrade`.
