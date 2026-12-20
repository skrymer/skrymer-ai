---
type: regex
target: { source: file, path: src/OrderTable.test.tsx }
match: contains
---
cellIn\(|columnheader|[A-Za-z]+\(\s*\w+\s*,\s*['"](Customer|Status|Total)['"]
