# Test data: a fixtures file and the tests that use it

backend-testing's *Test data* section states the rules (skrymer-ai ADR 0045). This page shows them on one
module, `billing`, whose invoices belong to a customer. The domain types, the `Customers` and
`Invoices` ports and their jOOQ adapters are the module's own.

## The fixtures file

One per module, in its test sources, beside the tests that use it:
`src/test/kotlin/com/acme/shop/billing/BillingFixtures.kt`. It is test code, written with the
first test that needs it; the mutation sweep mutates main sources only, so it needs no test of its own.

```kotlin
package com.acme.shop.billing

import com.acme.shop.billing.domain.Customer
import com.acme.shop.billing.domain.Invoice
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicInteger

/**
 * Taken once, as the JVM starts: Gradle's test worker id and the start time in base 36. A second run
 * on the same database, or a parallel fork on the same SQLite file, never repeats a key.
 */
private val run = (System.getProperty("org.gradle.test.worker") ?: "ide") +
    System.currentTimeMillis().toString(36)

/** Numbers the keys within the run. */
private val next = AtomicInteger()

fun nextEmail() = "customer-$run-${next.incrementAndGet()}@example.com"

fun nextNumber() = "INV-$run-${next.incrementAndGet()}"

fun customer(email: String = nextEmail(), name: String = "Ann Smith") = Customer(email, name)

fun invoice(
    customer: Customer,
    number: String = nextNumber(),
    issuedOn: LocalDate = LocalDate.of(2026, 3, 1),
    dueOn: LocalDate = issuedOn.plusDays(30),
    totalCents: Int = 2500,
) = Invoice(number, customer.email, issuedOn, dueOn, totalCents)

/** A variant two tests share, built on the factory, so the coupling to its data is one call. */
fun overdueInvoice(customer: Customer, today: LocalDate) = invoice(customer, dueOn = today.minusDays(1))
```

- **Fixed, readable defaults.** Every default is valid and the same on every run. Only the keys
  vary, through the run's prefix and the counter, and they only keep rows apart: no assertion
  depends on a key's value, and no test orders by one, so a mutant that one run kills every run
  kills.
- **Keys unique across runs and forks.** `build/test-data`, an IDE run and a second `./gradlew
  test` can find the last run's rows, and Gradle's `maxParallelForks` runs several JVMs on the same
  SQLite file. Gradle gives each fork its own `org.gradle.test.worker` ([*Testing in Java &
  JVM projects*](https://docs.gradle.org/current/userguide/java_testing.html)), and the start time
  tells runs apart, so no key repeats; run the suite twice on one database to see it.
- **Domain objects out.** The factories return what the ports take, so `Invoice`'s `init` rejects
  an invoice due before it is issued in a test too.
- **No builder class, no generator library.** Named and default arguments already let a test set
  only what matters to it.

## A service or API test

It stores rows through the ports, then drives the code under test. The work commits; nothing rolls
back or deletes afterwards.

```kotlin
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration::class)
class OverdueInvoicesApiTest {
    @Autowired lateinit var mvc: MockMvcTester
    @Autowired lateinit var customers: Customers
    @Autowired lateinit var invoices: Invoices

    @Test
    fun `a customer's overdue invoices are listed, and not the ones still due`() {
        // Given a customer with one invoice past its due date and one still due
        val ann = customer().also(customers::save)
        val overdue = overdueInvoice(ann, TODAY).also(invoices::save)
        invoices.save(invoice(ann, dueOn = TODAY.plusDays(5)))

        // When the customer's overdue invoices are asked for
        val result = mvc.get().uri("/customers/{email}/invoices/overdue?on=$TODAY", ann.email).exchange()

        // Then only the overdue one comes back
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().extractingPath("$[*].number").asArray().containsExactly(overdue.number)
    }
}

private val TODAY = LocalDate.of(2026, 6, 1)
```

- **A fresh owner per test.** Other tests' invoices stay in the database and change nothing, since
  the assertion names this customer's rows.
- **Not through the API.** The invoices are saved through the port, not `POST`ed, so a change to
  the create endpoint's validation can't fail this test.

## A persistence adapter's test

It arranges with jOOQ on the generated tables and calls the adapter only for the behaviour under
test, so a mapping bug the write and the read share can't hide.

```kotlin
@SpringBootTest
@Import(TestcontainersConfiguration::class)
class InvoicePersistenceTest {
    @Autowired lateinit var dsl: DSLContext
    @Autowired lateinit var persistence: InvoicePersistence

    @Test
    fun `a customer's invoices are found newest first, and no one else's`() {
        // Given two invoices of one customer and one of another, stored as rows
        val (ann, bob) = customer() to customer()
        listOf(ann, bob).forEach { dsl.insertInto(CUSTOMER).set(CUSTOMER.EMAIL, it.email).set(CUSTOMER.NAME, it.name).execute() }
        val older = invoice(ann, issuedOn = LocalDate.of(2026, 1, 1))
        val newer = invoice(ann, issuedOn = LocalDate.of(2026, 2, 1))
        listOf(older, newer, invoice(bob)).forEach(::insert)

        // When the first customer's invoices are found
        val found = persistence.issuedTo(ann.email)

        // Then they are hers, newest first
        assertThat(found).containsExactly(newer, older)
    }

    @Test
    fun `a saved invoice is stored with every column`() {
        // Given a customer's row and an invoice for them
        val ann = customer()
        dsl.insertInto(CUSTOMER).set(CUSTOMER.EMAIL, ann.email).set(CUSTOMER.NAME, ann.name).execute()
        val invoice = invoice(ann, totalCents = 4200)

        // When it is saved
        persistence.save(invoice)

        // Then its row holds each field in its own column
        val row = dsl.selectFrom(INVOICE).where(INVOICE.NUMBER.eq(invoice.number)).fetchSingle()
        assertThat(listOf(row.customerEmail, row.issuedOn, row.dueOn, row.totalCents))
            .containsExactly(ann.email, invoice.issuedOn, invoice.dueOn, 4200)
    }

    private fun insert(invoice: Invoice) {
        dsl.insertInto(INVOICE)
            .set(INVOICE.NUMBER, invoice.number)
            .set(INVOICE.CUSTOMER_EMAIL, invoice.customerEmail)
            .set(INVOICE.ISSUED_ON, invoice.issuedOn)
            .set(INVOICE.DUE_ON, invoice.dueOn)
            .set(INVOICE.TOTAL_CENTS, invoice.totalCents)
            .execute()
    }
}
```

- **A `@SpringBootTest`, or a slice that commits.** "JOOQ tests are transactional and roll back at
  the end of each test by default", and so are `@JdbcTest` and `@DataJpaTest` ([Spring
  Boot, *Testing Spring Boot Applications*](https://docs.spring.io/spring-boot/reference/testing/spring-boot-applications.html)).
  A slice keeps to the rule only with `@Transactional(propagation = Propagation.NOT_SUPPORTED)`.
- **The adapter is only the subject.** The find's test inserts with the DSL; the save's test reads
  back with the DSL. Neither uses the adapter to arrange or to check itself.
- **A table no owner scopes.** A test of a listing over the whole table deletes that table's rows in
  its own `// Given` (`dsl.deleteFrom(EXCHANGE_RATE).execute()`), never in another test's cleanup.
