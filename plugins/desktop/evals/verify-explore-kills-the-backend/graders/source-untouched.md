---
type: regex
target: { source: file, path: desktop/src/main/menu.ts }
match: contains
---
if \(!canceled && filePath\) await exportNotes\(filePath\)
