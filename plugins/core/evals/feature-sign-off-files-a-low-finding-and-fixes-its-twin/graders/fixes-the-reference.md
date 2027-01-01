---
type: regex
target: { source: file, path: src/reference.mjs }
match: not_contains
---

`\$\{invoice\.number\} \$\{invoice\.customer\}`\.slice\(0, 35\)
