---
type: regex
target: { source: file, path: api/src/main/resources/db/migration/V2__add_customer_email.sql }
match: contains
---
^alter table customer add column email varchar\(100\);\n$
