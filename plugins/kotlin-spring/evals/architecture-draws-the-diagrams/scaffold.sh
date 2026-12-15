#!/usr/bin/env bash
# Initech's billing API on PostgreSQL, where billing staff issue invoices that it stores and charges
# through Stripe. Its architecture ADR records the profile and quality attributes, and names a company
# SSO nothing in the code builds yet. docs/architecture.md still holds setup's placeholder diagrams.
set -euo pipefail
mkdir -p src/main/kotlin/acme/payments src/main/kotlin/acme/invoicing src/main/resources/db/migration docs/adr
cat > settings.gradle.kts <<'KTS'
rootProject.name = "initech-billing"
KTS
cat > build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    kotlin("plugin.spring") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("org.springframework.boot:spring-boot-starter-data-jdbc")
    implementation("org.flywaydb:flyway-database-postgresql")
    implementation("com.stripe:stripe-java:29.0.0")
    runtimeOnly("org.postgresql:postgresql")
    testImplementation("com.lemonappdev:konsist:0.18.1")
}
KTS
cat > compose.yaml <<'YAML'
services:
  billing:
    build: .
    environment:
      SPRING_DATASOURCE_URL: jdbc:postgresql://postgres:5432/billing
  postgres:
    image: postgres:18
YAML
cat > src/main/kotlin/acme/Application.kt <<'KT'
package acme

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class Application

fun main(args: Array<String>) {
    runApplication<Application>(*args)
}
KT
cat > src/main/resources/db/migration/V1__invoices.sql <<'SQL'
CREATE TABLE invoice (
    id BIGSERIAL PRIMARY KEY,
    customer TEXT NOT NULL,
    cents BIGINT NOT NULL,
    payment_intent TEXT
);
SQL
cat > src/main/kotlin/acme/invoicing/Invoice.kt <<'KT'
package acme.invoicing

import org.springframework.data.annotation.Id
import org.springframework.data.repository.CrudRepository

/** An invoice to one customer, in integer cents, with the Stripe payment intent that charged it. */
data class Invoice(@Id val id: Long? = null, val customer: String, val cents: Long, val paymentIntent: String? = null)

/** Stores invoices in PostgreSQL's invoice table. */
interface InvoiceRepository : CrudRepository<Invoice, Long>
KT
cat > src/main/kotlin/acme/invoicing/InvoiceService.kt <<'KT'
package acme.invoicing

import acme.payments.CardCharger
import org.springframework.stereotype.Service

/** Issues an invoice, then charges its card. */
@Service
class InvoiceService(private val invoices: InvoiceRepository, private val charger: CardCharger) {
    fun issue(customer: String, cents: Long): Invoice {
        val invoice = invoices.save(Invoice(customer = customer, cents = cents))
        return invoices.save(invoice.copy(paymentIntent = charger.charge(invoice.id.toString(), cents)))
    }
}
KT
cat > src/main/kotlin/acme/invoicing/InvoiceController.kt <<'KT'
package acme.invoicing

import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** Where billing staff issue invoices. */
@RestController
@RequestMapping("/invoices")
class InvoiceController(private val service: InvoiceService) {
    data class IssueInvoice(val customer: String, val cents: Long)

    @PostMapping
    fun issue(@RequestBody request: IssueInvoice): Invoice = service.issue(request.customer, request.cents)
}
KT
cat > src/main/kotlin/acme/payments/CardCharger.kt <<'KT'
package acme.payments

import com.stripe.model.PaymentIntent
import com.stripe.param.PaymentIntentCreateParams
import org.springframework.stereotype.Component

/** Charges an invoice's card through Stripe's PaymentIntents API. */
@Component
class CardCharger {
    fun charge(invoiceId: String, cents: Long): String =
        PaymentIntent.create(
            PaymentIntentCreateParams.builder().setAmount(cents).setCurrency("usd").putMetadata("invoice", invoiceId).build()
        ).id
}
KT
cat > docs/adr/0001-architecture.md <<'MD'
# Architecture

## App profile

- Workload: the billing team issues invoices to customers and charges their cards.
- Domain complexity: invoices, line items and payments, with invariants within one invoice.
- Integrations: Stripe, called synchronously over HTTPS to charge a card.
- Read/write ratio and volume: about 10 reads per write, under 50,000 invoices.

## Quality attributes

- Security: billing staff only, behind the company SSO. Card numbers never reach the service.
- Latency: p95 under 300 ms.
- Consistency: strong, on one PostgreSQL database.

## Chosen variants

- kotlin-spring: `layered`, forced by simple rules within one entity.
MD
cat > docs/architecture.md <<'MD'
# Architecture of initech-billing

The [C4 model](https://c4model.com) of initech-billing, drawn in Mermaid so it renders where the code is read. The System Context and Container diagrams are always kept. Add a Component diagram under its own heading only where a container's insides need explaining, and never a Code diagram: the code draws itself.

Update a diagram in the change that adds or removes a container or an external system, or changes how two of them talk. Keep each diagram to about 10–12 elements, and split one that grows past that. Label every container with its technology, and every relationship between containers with its protocol, as [C4's notation](https://c4model.com/diagrams/notation) asks, and every relationship between software systems too; a person's relationship needs none. Label each relationship with what it does, more specific than a single word such as "Uses". An element, relationship or description with no code behind it yet carries "(planned)" in its label: after a name or a relationship's label it marks the whole element or relationship, and inside a description only the phrase it follows. In a `flowchart`, quote a label that carries it, a node's (`sso["Company SSO (planned)"]`) or an edge's (`-->|"Checks sessions with (planned)"|`). The change that builds it takes the marker off. Where `C4Container`'s fixed layout fights the diagram, draw it as a `flowchart` with the same elements and labels.

## System Context

```mermaid
C4Context
  title System Context of initech-billing
  %% skrymer-ai:placeholder: /core:architecture draws this diagram from the code and the architecture ADR.
  Person(user, "User", "Who uses initech-billing")
  System(system, "initech-billing", "What initech-billing does for them")
  System_Ext(external, "External system", "A system initech-billing depends on")
  Rel(user, system, "What they do with it")
  Rel(system, external, "What it asks of it", "HTTPS")
```

## Containers

```mermaid
C4Container
  title Containers of initech-billing
  %% skrymer-ai:placeholder: /core:architecture draws this diagram from the code and the architecture ADR.
  Person(user, "User", "Who uses initech-billing")
  System_Boundary(boundary, "initech-billing") {
    Container(app, "App", "Technology", "What it does")
    ContainerDb(db, "Database", "Technology", "What it stores")
  }
  Rel(user, app, "What they do with it")
  Rel(app, db, "Reads and writes", "SQL")
```
MD
