---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/persistence/OrderPersistenceTest.kt }
match: contains
---
insertInto\(\s*CUSTOMER_ORDER|newRecord\(\s*CUSTOMER_ORDER|CustomerOrderRecord\(
