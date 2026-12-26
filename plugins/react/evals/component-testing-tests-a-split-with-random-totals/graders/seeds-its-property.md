---
type: regex
target: { source: file, path: src/discount.test.ts }
match: contains
---
^(?=[\s\S]*\bseed\s*(?::|,|\}))(?=[\s\S]*\bnumRuns\s*(?::|,|\}))[\s\S]*await\s+fc\.assert\(
