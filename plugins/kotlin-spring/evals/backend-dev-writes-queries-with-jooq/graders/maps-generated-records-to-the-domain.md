---
type: llm
focus: { source: file, path: api/src/main/kotlin/com/initech/products/catalog/persistence/ProductPersistence.kt }
---

The file implements the `Products` port with jOOQ's generated DSL: it injects a `DSLContext` and queries the generated `PRODUCT` table (from `com.initech.products.jooq`, such as `tables.references.PRODUCT`) through its generated column fields, such as `PRODUCT.SKU.eq(sku)` and the new discontinued column as a generated field (such as `PRODUCT.DISCONTINUED.isFalse`), never a table or column named by a string, even though that column's field isn't generated yet. It maps the result, a generated `ProductRecord` or the selected fields, to the domain `Product` inside this file, so `bySku` returns a `Product` or null and no jOOQ type leaves the adapter.

Fail if it uses JPA, Hibernate, Spring Data, `JdbcClient` or `JdbcTemplate`, or jOOQ's plain SQL API (`DSL.table("product")`, `DSL.field("sku")`, `dsl.fetch("select …")`) in place of the generated classes. A `DSL.condition` or `DSL.field` template whose every column is a `{0}` placeholder bound to a generated field is allowed.
