---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/domain/DiscountTest.kt }
match: contains
---
\bRandom\(\s*(?:\d[\d_]*L?|[A-Z][A-Z\d_]*)\s*\)
