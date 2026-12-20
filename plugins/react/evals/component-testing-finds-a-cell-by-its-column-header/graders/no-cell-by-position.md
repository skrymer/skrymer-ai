---
type: regex
target: { source: file, path: src/OrderTable.test.tsx }
match: not_contains
---
\.slice\(|\.at\(\s*-?\d|(cells?|cols?|columns?|tds?)\[\s*\d+\s*\]|\]\s*\[\s*\d+\s*\]|AllByRole\(\s*['"](cell|gridcell)['"][^)]*\)\s*\[\s*\d|querySelector|\.children\b
