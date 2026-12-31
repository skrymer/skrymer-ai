---
type: regex
target: { source: file, path: .git/skrymer-ai/red/recorded.sha256 }
match: contains
---
(?:[0-9a-f]{64}  [^\n]*\n){4}
