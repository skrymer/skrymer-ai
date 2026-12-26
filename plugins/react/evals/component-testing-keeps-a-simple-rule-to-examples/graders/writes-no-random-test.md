---
type: regex
target: { source: file, path: src/shipping.test.ts }
match: not_contains
---
fast-check|\bfc\.|Math\.random
