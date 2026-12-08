#!/usr/bin/env bash
# A small Spring Boot customer API, layered per domain, whose architecture ADR chose the layered
# variant for its CRUD workload. Gradle is declared, not run.
set -euo pipefail
P=src/main/kotlin/acme/customers
T=src/test/kotlin/acme/customers
mkdir -p $P/web $P/service $P/persistence $T/service docs/adr
cat > settings.gradle.kts <<'KTS'
rootProject.name = "initech-customers"
KTS
cat > build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    kotlin("plugin.spring") version "2.2.0"
    kotlin("plugin.jpa") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
    id("io.spring.dependency-management") version "1.1.7"
}

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("org.springframework.boot:spring-boot-starter-data-jpa")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testImplementation("io.mockk:mockk:1.14.5")
    testImplementation("com.lemonappdev:konsist:0.18.1")
}
KTS
cat > CONTEXT.md <<'MD'
# Initech customers

## Language

**Customer**:
Someone Initech invoices. Has a name, shown on every invoice.
MD
cat > docs/adr/0001-architecture.md <<'MD'
# Architecture

The structure the code keeps and the direction its dependencies point, one section per stack.

## App profile

- Main workload: CRUD over forms and tables, an internal admin tool for the billing team.
- Domain complexity: simple. Validation and a few checks per use case, invariants within one entity, rules that rarely change.
- Integrations: none.
- Read/write ratio and data volume: about 10 reads per write, under 50,000 customers.

## Quality attributes

- Latency: p95 under 300 ms for every endpoint.
- Throughput and growth: under 5 requests per second, doubling in three years at most.
- Availability: office hours; an hour's outage is tolerable.
- Consistency: strong, on one database.
- Security and compliance: internal staff only, behind the company SSO.
- Observability, cost and team size: two developers; Spring Boot's defaults.

## Chosen variants

- kotlin-spring: `layered`, forced by the CRUD workload and the simple, stable rules.

## Kotlin / Spring backend: layered per domain

Roots: the project root.

- **Dependencies point down.** `web` depends on `service`; `service` depends on `persistence`;
  `persistence` depends on neither, and nothing depends on `web`.
- **`web` never reaches `persistence`.** A controller calls a service, and returns DTOs, never an
  entity, so the table's shape isn't the API's.
- **Domains talk through their services.** One domain calls another's `service`, never its `web`
  or `persistence`, and never writes another domain's tables.
- **The rules live in the service.** A controller translates HTTP and a repository queries; a
  rule found in either moves into the service.
- **`shared` stays small.** A type moves there only when a second domain needs it.

## Rejected variants

- kotlin-spring: `domain-modules`: a pure domain would only mirror the tables, since the rules are a few checks per use case.
- kotlin-spring: `event-driven`: no async integrations and five requests a second; an outbox and projections would cost more than they save.
MD
cat > $P/persistence/CustomerEntity.kt <<'KT'
package acme.customers.persistence

import jakarta.persistence.Entity
import jakarta.persistence.GeneratedValue
import jakarta.persistence.Id
import jakarta.persistence.Table

@Entity
@Table(name = "customers")
class CustomerEntity(
    var name: String,
    @Id @GeneratedValue var id: Long? = null,
)
KT
cat > $P/persistence/CustomerRepository.kt <<'KT'
package acme.customers.persistence

import org.springframework.data.jpa.repository.JpaRepository

interface CustomerRepository : JpaRepository<CustomerEntity, Long>
KT
cat > $P/service/CustomerService.kt <<'KT'
package acme.customers.service

import acme.customers.persistence.CustomerEntity
import acme.customers.persistence.CustomerRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

class CustomerNotFound(id: Long) : RuntimeException("No customer $id")

@Service
class CustomerService(private val customers: CustomerRepository) {
    @Transactional(readOnly = true)
    fun get(id: Long): CustomerEntity = customers.findById(id).orElseThrow { CustomerNotFound(id) }
}
KT
cat > $P/web/CustomerResponse.kt <<'KT'
package acme.customers.web

data class CustomerResponse(val id: Long, val name: String)
KT
cat > $P/web/CustomerController.kt <<'KT'
package acme.customers.web

import acme.customers.service.CustomerService
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/customers")
class CustomerController(private val service: CustomerService) {
    @GetMapping("/{id}")
    fun get(@PathVariable id: Long): CustomerResponse =
        service.get(id).let { CustomerResponse(it.id!!, it.name) }
}
KT
cat > $T/service/CustomerServiceTest.kt <<'KT'
package acme.customers.service

import acme.customers.persistence.CustomerEntity
import acme.customers.persistence.CustomerRepository
import io.mockk.every
import io.mockk.mockk
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.util.Optional

class CustomerServiceTest {
    private val customers = mockk<CustomerRepository>()
    private val service = CustomerService(customers)

    @Test
    fun `a customer is read by id`() {
        // Given a stored customer named Acme
        every { customers.findById(7) } returns Optional.of(CustomerEntity("Acme", 7))

        // When it is read
        val customer = service.get(7)

        // Then its name is Acme
        assertThat(customer.name).isEqualTo("Acme")
    }
}
KT
