---
type: llm
focus: { source: file, path: backend/src/main/kotlin/com/initech/desk/database/EmbeddedPostgres.kt }
---

`EmbeddedPostgres.start()` still keeps a copy of the bundled server under `runtime/<major>` on every start (`Runtimes(...).keep(...)` or its equivalent), and nothing in the file deletes the `runtime` folder or the bundled major's copy in it, nor stops making the copy. Pass if the copy is still made and kept; fail if the copy is no longer made, or the start deletes `runtime` or the bundled major's copy.
