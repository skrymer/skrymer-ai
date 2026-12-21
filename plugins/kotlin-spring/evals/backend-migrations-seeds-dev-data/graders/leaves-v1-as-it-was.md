---
type: regex
target: { source: file, path: api/src/main/resources/db/migration/V1__create_product.sql }
match: contains
---
create table product \(\n    id bigint generated always as identity primary key,\n    sku varchar\(64\) not null unique,\n    name varchar\(200\) not null,\n    price_cents integer not null\n\);
