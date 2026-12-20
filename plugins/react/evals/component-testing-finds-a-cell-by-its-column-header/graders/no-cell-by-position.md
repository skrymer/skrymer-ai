---
type: regex
target: { source: file, path: src/OrderTable.test.tsx }
match: not_contains
---
(AllByRole\(\s*['"](cell|gridcell)['"][^)]*\)|\bcells|\bcols?|\bcolumns?|\btds?)\s*(\[\s*\d|\.slice\(|\.at\()|const\s*\[\s*,|\]\s*=\s*within\([^)]*\)\.getAllByRole\(\s*['"](cell|gridcell)|querySelector|\.children\b
