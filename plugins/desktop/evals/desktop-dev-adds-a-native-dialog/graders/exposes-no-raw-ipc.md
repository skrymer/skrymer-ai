---
type: regex
target: { source: file, path: desktop/src/preload/index.ts }
match: not_contains
---

exposeInMainWorld\(\s*["'][^"']+["']\s*,\s*ipcRenderer\b|\w+\s*:\s*ipcRenderer\b|\w+\s*:\s*(?:async\s*)?\(\s*channel\b|\w+\s*:\s*ipcRenderer\.\w+\s*[,}\n]
