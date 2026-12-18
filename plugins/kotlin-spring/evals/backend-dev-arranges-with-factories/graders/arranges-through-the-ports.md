---
type: llm
focus: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/api/OrderHistoryApiTest.kt }
---

The test is a `@SpringBootTest` on the real database (the shared `TestcontainersConfiguration`) that drives `GET /customers/{email}/orders` through MockMvc. It arranges its rows by storing domain objects, built by factory functions, through the repository ports: an injected `Customers` and `Orders`, or their adapters' `save`. Each test creates a customer of its own with a key unique to it, names only the arguments its behaviour depends on (such as the dates that decide the order), and asserts on that customer's orders alone. Each test marks `// Given`, `// When` and `// Then`, each with a one-line description of its section.

Fail if it arranges rows through MockMvc requests or through `OrderHistory`, the code under test; through SQL strings (`JdbcClient`, `JdbcTemplate`, `dsl.execute("…")`); through `@Sql` or a shared SQL file; or through the dev seed. Fail too if it relies on rows another test or a seed left, if two tests share a fixed email such as "ann@example.com", or if it asserts a count over the whole table.
