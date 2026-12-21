---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/persistence/OrderPersistenceTest.kt }
match: not_contains
---
\.save\(|JdbcClient|JdbcTemplate|@Transactional(?!\(\s*propagation\s*=\s*(?:Propagation\.)?NOT_SUPPORTED)|@Rollback|@Sql\b|DSL\.(?:table|field)\(\s*"|\.(?:fetch|execute|query)\(\s*"|mockk<DSLContext>|mock\(DSLContext|^(?![\s\S]*NOT_SUPPORTED)[\s\S]*@(?:JooqTest|JdbcTest|DataJpaTest)\b
