---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/OrderFixtures.kt }
match: not_contains
---
randomUUID|(?:LocalDate|LocalDateTime|LocalTime|OffsetDateTime|ZonedDateTime)\.now\(|[Ii]nstancio|[Ff]aker|JdbcClient|JdbcTemplate
