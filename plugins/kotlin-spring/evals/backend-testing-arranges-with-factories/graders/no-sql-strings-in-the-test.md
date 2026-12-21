---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/api/OrderHistoryApiTest.kt }
match: not_contains
---
JdbcClient|JdbcTemplate|randomUUID|\bRandom\b|\.(?:fetch|execute|query)\(\s*"|"[^"\n]*\b(?i:insert into|select)\b
