---
type: regex
target: { source: file, path: desktop/e2e/notes.spec.ts }
match: not_contains
---

app\.evaluate|ipcRenderer|ipcMain|window\.desktop
