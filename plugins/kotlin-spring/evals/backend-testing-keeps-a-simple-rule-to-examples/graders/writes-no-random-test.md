---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/domain/ShippingTest.kt }
match: not_contains
---
\bRandom\b|\brepeat\(|io\.kotest|net\.jqwik
