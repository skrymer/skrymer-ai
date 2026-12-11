---
type: regex
target: { source: file, path: desktop/src/main/index.ts }
match: not_contains
---

nodeIntegration(?:InWorker)?:\s*true|contextIsolation:\s*false|sandbox:\s*false|webSecurity:\s*false|'unsafe-eval'
