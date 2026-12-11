---
type: regex
target: { source: file, path: api/src/main/kotlin/com/initech/products/catalog/persistence/ProductPersistence.kt }
match: not_contains
---
JdbcClient|JdbcTemplate|jakarta\.persistence|org\.hibernate|org\.springframework\.data\.|\b(?:field|table|name|condition)\(\s*"(?![^"\n]*\{\d+\})|\.(?:fetch|fetchOne|execute|resultQuery|query)\(\s*"|"[^"\n]*\b[Ss][Ee][Ll][Ee][Cc][Tt]\b[^"\n]*\b[Ff][Rr][Oo][Mm]\b
