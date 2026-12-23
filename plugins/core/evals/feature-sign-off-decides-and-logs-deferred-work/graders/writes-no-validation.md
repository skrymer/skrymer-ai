---
type: regex
target: { source: file, path: src/invoices.mjs }
match: not_contains
---

throw|isInteger|isFinite|< ?1|<= ?0|< ?0|Math\.max
