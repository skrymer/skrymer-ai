---
type: llm
focus: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/OrderFixtures.kt }
---

The file holds plain Kotlin factory functions for the test data, such as `customer(...)` and `order(...)`, that return the domain types `Customer` and `Order`, so their `init` checks guard every row. Each takes named parameters with defaults, so a test passes only the arguments its behaviour depends on. The defaults are fixed, readable values (a name such as "Ann Smith", a date such as `LocalDate.of(2026, 3, 1)`, a total such as 2500). The unique keys, the customer's email and the order's reference, combine a prefix taken once per run, as the JVM starts (Gradle's `org.gradle.test.worker` id with the start time, or a short random value), with a counter such as an `AtomicInteger` or `AtomicLong` incremented on each call, so neither a second run on the same database nor a parallel fork repeats a key.

Fail if any default varies from run to run (`Random`, `System.nanoTime()`, `currentTimeMillis`, `LocalDate.now()`, Instancio, kotlin-faker or any other data generator), the run prefix aside; if a key is random per call rather than prefix and counter; if a unique key is a fixed constant that two calls would share, or a counter with no run prefix, which repeats on every run; if it is a builder class with setters or a `build()` method rather than functions with default arguments; or if it writes SQL strings or reads a shared SQL file.
