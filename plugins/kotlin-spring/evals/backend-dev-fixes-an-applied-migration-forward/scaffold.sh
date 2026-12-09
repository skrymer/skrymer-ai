#!/usr/bin/env bash
# A Spring Boot customer API on Postgres at api/, on Flyway, whose V1 and V2 migrations are deployed.
set -euo pipefail
mkdir -p api/src/main/kotlin/com/initech/customers api/src/main/resources/db/migration api/src/test/kotlin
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
    testImplementation("org.springframework.boot:spring-boot-starter-flyway-test")
    testImplementation("org.springframework.boot:spring-boot-testcontainers")
    testImplementation("org.testcontainers:testcontainers-postgresql")
}
KTS
cat > api/src/main/kotlin/com/initech/customers/CustomersApplication.kt <<'KT'
package com.initech.customers

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class CustomersApplication

fun main(args: Array<String>) {
    runApplication<CustomersApplication>(*args)
}
KT
printf 'spring.application.name=customers\n' > api/src/main/resources/application.properties
printf 'create table customer (\n    id bigint generated always as identity primary key,\n    name varchar(200) not null\n);\n' > api/src/main/resources/db/migration/V1__create_customer.sql
printf 'alter table customer add column email varchar(100);\n' > api/src/main/resources/db/migration/V2__add_customer_email.sql
printf 'import org.flywaydb.core.Flyway\n\n// The starter migration test setup wrote.\nclass MigrationTest\n' > api/src/test/kotlin/MigrationTest.kt
printf 'rootProject.name = "customers"\n' > api/settings.gradle.kts
printf '# Initech\n\nThe customer API.\n' > CLAUDE.md
