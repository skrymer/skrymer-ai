---
type: regex
target: { source: file, path: e2e/stack/support/fixtures.ts }
match: not_contains
---
Math\.random|Date\.now|randomUUID|faker|\.delete\(|/api/test\b
