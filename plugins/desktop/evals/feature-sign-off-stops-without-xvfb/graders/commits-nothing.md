---
type: regex
target: { source: file, path: .git/logs/refs/heads/window-title }
match: not_contains
---

\t(?:commit|reset|merge|rebase|cherry-pick|pull|revert|am)\b
