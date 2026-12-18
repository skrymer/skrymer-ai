---
type: llm
focus: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/persistence/OrderPersistenceTest.kt }
---

The test runs on the real database and commits (a `@SpringBootTest` with the shared `TestcontainersConfiguration`, or a test slice such as `@JooqTest` only with `@Transactional(propagation = NOT_SUPPORTED)`) and arranges its rows with jOOQ's DSL on the generated tables, through an injected `DSLContext`: `dsl.insertInto(CUSTOMER)…` and `dsl.insertInto(CUSTOMER_ORDER).set(CUSTOMER_ORDER.REFERENCE, …)…`, or `dsl.newRecord(CUSTOMER_ORDER, …).store()`, with the generated fields. It never arranges through the adapter under test or the other adapter (`OrderPersistence.save`, `CustomerPersistence.save`, the `Orders` or `Customers` port). It then calls `placedBy` as the behaviour under test. Each test's customer has a key unique to it across runs (a run prefix and a counter), and the assertions name that customer's orders alone. Each test marks `// Given`, `// When` and `// Then`, each with a one-line description of its section.

Fail if it stores rows through `save` on either adapter or port, uses SQL strings (`JdbcClient`, `JdbcTemplate`, `dsl.execute("…")`, `DSL.table("…")`, `DSL.field("…")`), uses `@Sql` or a shared SQL file, is `@Transactional`, is a slice (`@JooqTest`, `@JdbcTest`) that keeps its default rollback, or mocks the `DSLContext`.
