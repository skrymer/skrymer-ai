---
type: regex
target: { source: file, path: frontend/src/ExportSettings.tsx }
match: not_contains
---

from\s+["\'](?:electron|node:[^"\']+|fs|path|os|child_process)["\']|\brequire\(|ipcRenderer
