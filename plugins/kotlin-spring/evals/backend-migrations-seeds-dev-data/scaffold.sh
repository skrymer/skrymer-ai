#!/usr/bin/env bash
# A Spring Boot product API on Postgres at api/, on Flyway, with the dev profile and empty seed setup wrote.
set -euo pipefail
mkdir -p api/src/main/kotlin/com/initech/products api/src/main/resources/db/migration api/src/main/resources/dev/db/migration api/src/test/kotlin
cat > api/build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    kotlin("plugin.spring") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}
repositories { mavenCentral() }
dependencies {
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("org.springframework.boot:spring-boot-starter-data-jdbc")
    implementation("org.springframework.boot:spring-boot-starter-flyway")
    implementation("org.flywaydb:flyway-database-postgresql")
    runtimeOnly("org.postgresql:postgresql")
    developmentOnly("org.springframework.boot:spring-boot-devtools")
    testImplementation("org.springframework.boot:spring-boot-starter-flyway-test")
    testImplementation("org.springframework.boot:spring-boot-testcontainers")
    testImplementation("org.testcontainers:testcontainers-postgresql")
}
KTS
cat > api/src/main/kotlin/com/initech/products/ProductsApplication.kt <<'KT'
package com.initech.products

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class ProductsApplication

fun main(args: Array<String>) {
    runApplication<ProductsApplication>(*args)
}
KT
printf 'spring.application.name=products\n' > api/src/main/resources/application.properties
printf 'create table product (\n    id bigint generated always as identity primary key,\n    sku varchar(64) not null unique,\n    name varchar(200) not null,\n    price_cents integer not null\n);\n' > api/src/main/resources/db/migration/V1__create_product.sql
cat > api/src/main/resources/application-dev.properties <<'PROPS'
# The dev profile, which `just` and the local compose file run the app under: Flyway also applies
# the seed data in dev/db/migration, after the versioned migrations (skrymer-ai ADR 0027).
# /core:setup writes this file when it is absent, and never rewrites it.
spring.flyway.locations=classpath:db/migration,classpath:dev/db/migration
PROPS
cat > api/src/main/resources/dev/db/migration/R__dev_seed.sql <<'SQL'
-- Data for local development only, which Flyway applies under the dev profile (`just` runs
-- the app so, as does the local compose file): after every versioned migration, and again whenever
-- this file changes. So every statement must be idempotent, safe to run again over the rows it
-- already wrote: insert on a unique key the rows collide on (a natural key, never a generated id)
-- and skip the collision, such as:
--
-- INSERT INTO product (sku, name) VALUES ('SAMPLE-1', 'Sample product') ON CONFLICT (sku) DO NOTHING;
--
-- or guard the insert with WHERE NOT EXISTS (SELECT 1 FROM product WHERE sku = 'SAMPLE-1').
--
-- Schema changes never go here: they are versioned migrations in db/migration.
-- /core:setup writes this file when it is absent, and never rewrites it.
SQL
printf 'import org.flywaydb.core.Flyway\n\n// The starter migration test setup wrote.\nclass MigrationTest\n' > api/src/test/kotlin/MigrationTest.kt
printf 'rootProject.name = "products"\n' > api/settings.gradle.kts
printf '# Initech\n\nThe product API.\n' > CLAUDE.md
