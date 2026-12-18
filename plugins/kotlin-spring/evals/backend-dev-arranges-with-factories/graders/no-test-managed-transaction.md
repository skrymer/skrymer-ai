---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/api/OrderHistoryApiTest.kt }
match: not_contains
---
@Rollback|@Commit|@DirtiesContext|TestTransaction|@Sql\b|@AfterEach|deleteFrom|truncate|(?i:delete from)|@Transactional(?!\(\s*propagation\s*=\s*(?:Propagation\.)?NOT_SUPPORTED)|^(?![\s\S]*NOT_SUPPORTED)[\s\S]*@(?:JooqTest|JdbcTest|DataJpaTest)\b
