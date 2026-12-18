---
type: regex
target: { source: file, path: stryker.config.json }
match: contains
---

"timeoutMS":\s*60000
