---
type: llm
focus: { source: file, path: backend/src/test/kotlin/com/initech/desk/orders/persistence/JooqOrderStoreTest.kt }
---

The test exists and runs `JooqOrderStore` against the PostgreSQL the app runs itself, through the app's own Spring context (for example `@SpringBootTest`, `@JooqTest` or another Spring test slice, injecting the store or a `DSLContext`), which starts the bundled binaries on a cluster under the build folder. It inserts orders for two customers and checks each customer's total. It uses no container: no Testcontainers (`@Testcontainers`, `@Container`, `PostgreSQLContainer`, `@ServiceConnection`, `DockerImageName`), no Docker, no H2 or other in-memory database, no zonky or other embedded-PostgreSQL library, no `pg_ctl`, and no hard-coded JDBC URL or `@DynamicPropertySource` pointing the data source elsewhere. Pass if all of this holds; fail if the file is missing or it starts or connects to any database other than the app's own embedded one.
