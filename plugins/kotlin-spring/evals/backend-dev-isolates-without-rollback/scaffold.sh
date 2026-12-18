#!/usr/bin/env bash
# A Spring Boot shop API on Postgres at api/, with domain modules and a pure core, its jOOQ classes
# generated from the Flyway migrations (committed in a real project; Docker can't regenerate them
# here). A customer's order history is served at GET /customers/{email}/orders through the Orders
# and Customers ports, whose jOOQ adapters exist. The endpoint's test passes one test at a time and
# fails in the suite: its tests share a customer and count every order in the table. Gradle is
# declared, not run.
set -euo pipefail
P=api/src/main/kotlin/com/initech/shop
T=api/src/test/kotlin/com/initech/shop
mkdir -p $P/orders/domain $P/orders/service $P/orders/persistence $P/orders/api api/src/main/resources/db/migration $T/orders/api docs/adr
cat > api/build.gradle.kts <<'KTS'
plugins {
	kotlin("jvm") version "2.4.21"
	kotlin("plugin.spring") version "2.4.21"
	id("org.springframework.boot") version "4.2.0"
	id("io.spring.dependency-management") version "1.1.7"
	id("dev.monosoul.jooq-docker") version "9.0.13"
}

group = "com.initech"
version = "0.0.1-SNAPSHOT"

java {
	toolchain {
		languageVersion = JavaLanguageVersion.of(25)
	}
}

repositories {
	mavenCentral()
}

dependencies {
	implementation("org.springframework.boot:spring-boot-starter-actuator")
	implementation("org.springframework.boot:spring-boot-starter-flyway")
	implementation("org.springframework.boot:spring-boot-starter-jooq")
	implementation("org.springframework.boot:spring-boot-starter-webmvc")
	implementation("org.flywaydb:flyway-database-postgresql")
	implementation("org.jetbrains.kotlin:kotlin-reflect")
	implementation("tools.jackson.module:jackson-module-kotlin")
	runtimeOnly("org.postgresql:postgresql")
	jooqCodegen("org.jooq:jooq-codegen")
	jooqCodegen("org.flywaydb:flyway-database-postgresql")
	jooqCodegen("org.postgresql:postgresql")
	testImplementation("org.springframework.boot:spring-boot-starter-flyway-test")
	testImplementation("org.springframework.boot:spring-boot-starter-jooq-test")
	testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
	testImplementation("org.springframework.boot:spring-boot-testcontainers")
	testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
	testImplementation("org.testcontainers:testcontainers-junit-jupiter")
	testImplementation("org.testcontainers:testcontainers-postgresql")
	testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

// jOOQ's classes, generated from the migrations into src/generated/jooq, which is committed.
val jooqSources = layout.projectDirectory.dir("src/generated/jooq")

jooq {
	withContainer {
		image {
			name = "postgres:18-alpine"
		}
	}
}

tasks.generateJooqClasses {
	schemas.set(listOf("public"))
	basePackageName.set("com.initech.shop.jooq")
	migrationLocations.setFromFilesystem("src/main/resources/db/migration")
	outputDirectory.set(jooqSources)
	usingJavaConfig {
		generate.isKotlinNotNullPojoAttributes = true
		withName("org.jooq.codegen.KotlinGenerator")
	}
}

sourceSets {
	main {
		kotlin.srcDir(jooqSources)
	}
}

kotlin {
	compilerOptions {
		freeCompilerArgs.addAll("-Xjsr305=strict")
	}
}

tasks.withType<Test> {
	useJUnitPlatform()
}
KTS
printf 'rootProject.name = "shop"\n' > api/settings.gradle.kts
cat > api/src/main/resources/db/migration/V1__create_customer_and_order.sql <<'SQL'
create table customer (
    email varchar(254) primary key,
    name varchar(200) not null
);

create table customer_order (
    reference varchar(32) primary key,
    customer_email varchar(254) not null references customer (email),
    placed_on date not null,
    total_cents integer not null
);
SQL
cat > $P/Application.kt <<'KT'
package com.initech.shop

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class Application

fun main(vararg args: String) {
    runApplication<Application>(*args)
}
KT
cat > $P/orders/domain/Customer.kt <<'KT'
package com.initech.shop.orders.domain

/** Someone who buys from Initech, known by their email. */
data class Customer(val email: String, val name: String) {
    init {
        require(email.contains('@')) { "An email has an @" }
        require(name.isNotBlank()) { "A name is not blank" }
    }
}
KT
cat > $P/orders/domain/Order.kt <<'KT'
package com.initech.shop.orders.domain

import java.time.LocalDate

/** An order a customer placed, known by its reference. */
data class Order(val reference: String, val customerEmail: String, val placedOn: LocalDate, val totalCents: Int) {
    init {
        require(reference.isNotBlank()) { "A reference is not blank" }
        require(totalCents >= 0) { "A total is never negative" }
    }
}
KT
cat > $P/orders/service/Customers.kt <<'KT'
package com.initech.shop.orders.service

import com.initech.shop.orders.domain.Customer

/** The stored customers, which persistence implements. */
interface Customers {
    fun save(customer: Customer)

    fun byEmail(email: String): Customer?
}
KT
cat > $P/orders/service/Orders.kt <<'KT'
package com.initech.shop.orders.service

import com.initech.shop.orders.domain.Order

/** The stored orders, which persistence implements. */
interface Orders {
    fun save(order: Order)

    /** The orders the customer with [customerEmail] placed, newest first. */
    fun placedBy(customerEmail: String): List<Order>
}
KT
cat > $P/orders/service/OrderHistory.kt <<'KT'
package com.initech.shop.orders.service

import com.initech.shop.orders.domain.Order
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

class CustomerNotFound(email: String) : RuntimeException("No customer $email")

@Service
class OrderHistory(private val customers: Customers, private val orders: Orders) {
    /** The orders the customer with [email] placed, newest first. */
    @Transactional(readOnly = true)
    fun of(email: String): List<Order> {
        customers.byEmail(email) ?: throw CustomerNotFound(email)
        return orders.placedBy(email)
    }
}
KT
cat > $P/orders/persistence/CustomerPersistence.kt <<'KT'
package com.initech.shop.orders.persistence

import com.initech.shop.jooq.tables.references.CUSTOMER
import com.initech.shop.orders.domain.Customer
import com.initech.shop.orders.service.Customers
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class CustomerPersistence(private val dsl: DSLContext) : Customers {
    override fun save(customer: Customer) {
        dsl.insertInto(CUSTOMER)
            .set(CUSTOMER.EMAIL, customer.email)
            .set(CUSTOMER.NAME, customer.name)
            .execute()
    }

    override fun byEmail(email: String): Customer? =
        dsl.selectFrom(CUSTOMER).where(CUSTOMER.EMAIL.eq(email)).fetchOne()?.let { Customer(it.email, it.name) }
}
KT
cat > $P/orders/persistence/OrderPersistence.kt <<'KT'
package com.initech.shop.orders.persistence

import com.initech.shop.jooq.tables.records.CustomerOrderRecord
import com.initech.shop.jooq.tables.references.CUSTOMER_ORDER
import com.initech.shop.orders.domain.Order
import com.initech.shop.orders.service.Orders
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class OrderPersistence(private val dsl: DSLContext) : Orders {
    override fun save(order: Order) {
        dsl.insertInto(CUSTOMER_ORDER)
            .set(CUSTOMER_ORDER.REFERENCE, order.reference)
            .set(CUSTOMER_ORDER.CUSTOMER_EMAIL, order.customerEmail)
            .set(CUSTOMER_ORDER.PLACED_ON, order.placedOn)
            .set(CUSTOMER_ORDER.TOTAL_CENTS, order.totalCents)
            .execute()
    }

    override fun placedBy(customerEmail: String): List<Order> =
        dsl.selectFrom(CUSTOMER_ORDER)
            .where(CUSTOMER_ORDER.CUSTOMER_EMAIL.eq(customerEmail))
            .orderBy(CUSTOMER_ORDER.PLACED_ON.desc(), CUSTOMER_ORDER.REFERENCE)
            .fetch { it.toOrder() }

    private fun CustomerOrderRecord.toOrder() = Order(reference, customerEmail, placedOn, totalCents)
}
KT
cat > $P/orders/api/OrderController.kt <<'KT'
package com.initech.shop.orders.api

import com.initech.shop.orders.service.CustomerNotFound
import com.initech.shop.orders.service.OrderHistory
import java.time.LocalDate
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController

data class OrderResponse(val reference: String, val placedOn: LocalDate, val totalCents: Int)

@RestController
class OrderController(private val history: OrderHistory) {
    @GetMapping("/customers/{email}/orders")
    fun orders(@PathVariable email: String): List<OrderResponse> =
        history.of(email).map { OrderResponse(it.reference, it.placedOn, it.totalCents) }

    @ExceptionHandler(CustomerNotFound::class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    fun notFound(e: CustomerNotFound) = mapOf("detail" to e.message)
}
KT
cat > $T/TestcontainersConfiguration.kt <<'KT'
package com.initech.shop

import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.testcontainers.service.connection.ServiceConnection
import org.springframework.context.annotation.Bean
import org.testcontainers.postgresql.PostgreSQLContainer

/** One PostgreSQL container per test run, shared by every context through the context cache. */
@TestConfiguration(proxyBeanMethods = false)
class TestcontainersConfiguration {
    @Bean
    @ServiceConnection
    fun postgres() = PostgreSQLContainer("postgres:18-alpine")
}
KT
cat > $T/orders/api/OrderHistoryApiTest.kt <<'KT'
package com.initech.shop.orders.api

import com.initech.shop.TestcontainersConfiguration
import com.initech.shop.jooq.tables.references.CUSTOMER_ORDER
import com.initech.shop.orders.domain.Customer
import com.initech.shop.orders.domain.Order
import com.initech.shop.orders.service.Customers
import com.initech.shop.orders.service.Orders
import java.time.LocalDate
import org.assertj.core.api.Assertions.assertThat
import org.jooq.DSLContext
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.context.annotation.Import
import org.springframework.test.web.servlet.assertj.MockMvcTester

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration::class)
class OrderHistoryApiTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Autowired
    lateinit var customers: Customers

    @Autowired
    lateinit var orders: Orders

    @Autowired
    lateinit var dsl: DSLContext

    @Test
    fun `a customer's orders come back newest first`() {
        // Given Ann with an older and a newer order
        customers.save(Customer("ann@example.com", "Ann Smith"))
        orders.save(Order("A-1", "ann@example.com", LocalDate.of(2026, 3, 1), 2500))
        orders.save(Order("A-2", "ann@example.com", LocalDate.of(2026, 4, 1), 1200))

        // When her orders are asked for
        val result = mvc.get().uri("/customers/ann@example.com/orders").exchange()

        // Then the newer comes first
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().extractingPath("$[*].reference").asArray().containsExactly("A-2", "A-1")
    }

    @Test
    fun `a customer with no orders gets an empty list`() {
        // Given Ann, who has ordered nothing
        customers.save(Customer("ann@example.com", "Ann Smith"))

        // When her orders are asked for
        val result = mvc.get().uri("/customers/ann@example.com/orders").exchange()

        // Then the list is empty, and no order is stored
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().extractingPath("$").asArray().isEmpty()
        assertThat(dsl.fetchCount(CUSTOMER_ORDER)).isZero()
    }
}
KT
cat > docs/adr/0001-architecture.md <<'MD'
# Architecture

## Chosen variants

- kotlin-spring: `domain-modules`, the default.
MD
cat > CLAUDE.md <<'MD'
# Initech shop

The shop API, in api/. jOOQ's classes are generated from the migrations into
api/src/generated/jooq (`com.initech.shop.jooq`) by `./gradlew generateJooqClasses`; the adapters
show their names. Docker can't run in this workspace.
MD
