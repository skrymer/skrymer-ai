---
type: regex
target: { source: file, path: src/orders-api.mjs }
match: contains
---
total: order\.cents / 100 \}\)
