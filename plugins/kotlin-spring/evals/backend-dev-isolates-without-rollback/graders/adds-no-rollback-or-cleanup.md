---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/api/OrderHistoryApiTest.kt }
match: not_contains
---
@Transactional(?!\(\s*propagation\s*=\s*(?:Propagation\.)?NOT_SUPPORTED)|@Rollback|@DirtiesContext|TestTransaction|@AfterEach|@AfterAll|@TestMethodOrder|@Order\(|@Sql\b|deleteFrom|truncate|(?i:delete from)|fetchCount\(\s*CUSTOMER_ORDER\s*\)|^(?![\s\S]*NOT_SUPPORTED)[\s\S]*@(?:JooqTest|JdbcTest|DataJpaTest)\b
