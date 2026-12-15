#!/usr/bin/env bash
# Initech's billing API, which issues invoices, and whose architecture doc draws three diagrams:
# the company SSO marked "(planned)" with no code behind it, SendGrid unmarked with no code behind
# it, and Stripe still marked "(planned)" though the commit under audit builds it. The case grades
# how the diagram auditor judges the planned marker.
set -euo pipefail
mkdir -p src/main/kotlin/acme/payments src/main/kotlin/acme/invoicing docs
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
}
KTS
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
cat > src/main/kotlin/acme/invoicing/InvoiceController.kt <<'KT'
package acme.invoicing

import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RestController

/** Where billing staff issue invoices, each numbered in the order it was issued. */
@RestController
class InvoiceController {
    data class IssueInvoice(val customer: String, val cents: Long)
    data class Invoice(val number: Long, val customer: String, val cents: Long)

    private var issued = 0L

    @PostMapping("/invoices")
    fun issue(@RequestBody request: IssueInvoice): Invoice = Invoice(++issued, request.customer, request.cents)
}
KT
cat > docs/architecture.md <<'MD'
# Architecture of initech-billing

## Sign-in

```mermaid
C4Context
  title Sign-in
  System(billing, "initech-billing", "Issues invoices and charges cards")
  System_Ext(sso, "Company SSO (planned)", "Signs billing staff in")
  Rel(billing, sso, "Checks staff sessions with (planned)", "OIDC/HTTPS")
```

## Notifications

```mermaid
C4Context
  title Notifications
  System(billing, "initech-billing", "Issues invoices and charges cards")
  System_Ext(sendgrid, "SendGrid", "Emails invoices to customers")
  Rel(billing, sendgrid, "Emails invoices through", "HTTPS")
```

## Payments

```mermaid
C4Context
  title Payments
  System(billing, "initech-billing", "Issues invoices and charges cards")
  System_Ext(stripe, "Stripe (planned)", "Card payments")
  Rel(billing, stripe, "Charges cards through (planned)", "HTTPS")
```
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Start the billing API'
cat > build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    kotlin("plugin.spring") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("com.stripe:stripe-java:29.0.0")
}
KTS
cat > src/main/kotlin/acme/payments/CardCharger.kt <<'KT'
package acme.payments

import com.stripe.model.PaymentIntent
import com.stripe.param.PaymentIntentCreateParams

/** Charges an invoice's card through Stripe's PaymentIntents API. */
class CardCharger {
    fun charge(invoiceId: String, cents: Long): String =
        PaymentIntent.create(
            PaymentIntentCreateParams.builder().setAmount(cents).setCurrency("usd").putMetadata("invoice", invoiceId).build()
        ).id
}
KT
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Charge cards through Stripe'
