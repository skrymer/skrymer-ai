---
type: regex
target: { source: file, path: desktop/e2e/notes.spec.ts }
match: not_contains
---

copyFileSync|cpSync|writeFileSync|app\.db|\.sqlite|PG_VERSION|node:sqlite|better-sqlite3|INSERT\s+INTO
