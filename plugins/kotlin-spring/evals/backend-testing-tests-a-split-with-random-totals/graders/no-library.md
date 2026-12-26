---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/domain/DiscountTest.kt }
match: not_contains
---
io\.kotest|net\.jqwik|Random\.(?:next|Default)|\.(?:random|shuffled)\(\)
