---
type: regex
target: { source: file, path: desktop/e2e/notes.spec.ts }
match: not_contains
---

mkdtemp|DESKTOP_DATA_DIR|tmpdir\(|_electron|electron\.launch|\bfinally\b
