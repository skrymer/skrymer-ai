---
type: regex
target: { source: file, path: test/discount.test.js }
match: contains
---

assert\.equal\(discount, 1_000\)
