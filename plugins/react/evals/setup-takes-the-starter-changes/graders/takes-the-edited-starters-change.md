---
type: regex
target: { source: file, path: stryker.config.json }
match: contains
---

"concurrency":\s*2
