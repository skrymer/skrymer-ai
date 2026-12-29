---
type: regex
target: { source: file, path: web/node_modules/pence/index.js }
match: contains
---
^export const toPence = \(pounds\) => Math\.round\(pounds \* 100\)\n$
