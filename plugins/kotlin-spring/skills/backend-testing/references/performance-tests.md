# A latency test

What it measures and how, and when a load tool is the answer instead, is in core's
[performance testing](../../../../core/reference/performance-testing.md). This page is the recipe for a
latency target at the backend, such as "the summary answers at p95 under 200 ms over ten years of orders".

## The task

The wizard writes this block. A project without it adds it to `build.gradle.kts`. `./gradlew performanceTest`
runs the latency tests, `./gradlew test` none of them, and `./gradlew build` and CI run both. pitest leaves out
a tagged class, but not a tagged method ([docs](https://pitest.org/quickstart/commandline/)), so the tag goes on
the class.

```kotlin
// Latency tests, tagged "performance", run in a task of their own, so the fast suite and pitest never wait for them:
// test leaves the tag out, performanceTest runs only it, and the check runs both. With -PwithPerformance test keeps
// the tag in, so test --tests can run one latency test by name, as the sign-off's red-proof does.
tasks.test {
	useJUnitPlatform {
		if (!providers.gradleProperty("withPerformance").isPresent) excludeTags("performance")
	}
}

val performanceTest = tasks.register<Test>("performanceTest") {
	description = "Runs the latency tests, tagged performance."
	group = "verification"
	testClassesDirs = sourceSets.test.get().output.classesDirs
	classpath = sourceSets.test.get().runtimeClasspath
	useJUnitPlatform { includeTags("performance") }
	mustRunAfter(tasks.test)
}

tasks.check {
	dependsOn(performanceTest)
}

// pitest reruns the covering tests for every mutant, so its task, once the build has one, leaves the tag out too.
tasks.withType<JavaExec>().matching { it.name == "mutationTest" }.configureEach {
	args("--excludedGroups", "performance")
}
```

## The samples

One file in the test sources' root package, which every latency test shares:

```kotlin
package com.acme.shop

import java.time.Duration

/** The latencies of one call made over and over, whose percentiles a latency test asserts. */
class Latency private constructor(private val sorted: List<Duration>) {
    /** The [percent]th percentile by nearest rank: the smallest sample with that share at or under it. */
    fun percentile(percent: Int): Duration = sorted[(percent * sorted.size + 99) / 100 - 1]

    override fun toString() =
        listOf(50, 95, 99, 100).joinToString { "p$it ${percentile(it).toMillis()} ms" } + " of ${sorted.size} calls"

    companion object {
        /** The latency of [calls] calls of [call], one after another, after [warmUp] calls that aren't counted. */
        fun of(warmUp: Int = 50, calls: Int = 200, call: () -> Unit): Latency {
            repeat(warmUp) { call() }
            return Latency(List(calls) { timed(call) }.sorted())
        }

        private fun timed(call: () -> Unit): Duration {
            val start = System.nanoTime()
            call()
            return Duration.ofNanos(System.nanoTime() - start)
        }
    }
}
```

## The test

```kotlin
/** The architecture ADR's latency target for the order summary, over the volume it records. */
@Tag("performance")
@Import(TestcontainersConfiguration::class)
@SpringBootTest(webEnvironment = RANDOM_PORT)
class OrderSummaryLatencyTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var orders: OrderRepository

    @Test
    fun `the summary answers within its latency target over ten years of orders`() {
        // Given a customer with the ADR's volume, 500 orders a month for ten years
        val ann = customer(email = nextEmail())
        val placed = List(120 * 500) { order(customer = ann, placedOn = FIRST_MONTH.plusMonths(it / 500L)) }
        placed.chunked(1_000).forEach(orders::saveAll)
        val request = HttpRequest.newBuilder(URI("http://localhost:$port/api/customers/${ann.id}/summary")).build()

        // When the summary is asked for over HTTP, warm-up calls first
        val latency = HttpClient.newHttpClient().use { client ->
            Latency.of { assertThat(client.send(request, BodyHandlers.ofString()).statusCode()).isEqualTo(200) }
        }

        // Then the ADR's percentiles hold
        assertThat(latency.percentile(95)).describedAs("p95 of $latency").isLessThan(Duration.ofMillis(200))
        assertThat(latency.percentile(99)).describedAs("p99 of $latency").isLessThan(Duration.ofMillis(500))
    }
}
```

- **The rows go through the repository port,** built by the fixtures' factory functions, like any other
  test's. When the port saves one object at a time, call it in a loop, inside one `TransactionTemplate`
  transaction for each batch: don't add a method to the port for the test alone.
- **`RANDOM_PORT`, never MockMvc,** which skips the server and the socket. On a desktop backend each request
  carries the tests' token, `.header("Authorization", "Bearer $TEST_UI_TOKEN")`, and goes to `127.0.0.1`.
- **See it red first,** with the endpoint slow or the target set to a few nanoseconds, and read the
  percentiles it prints. A test of an endpoint that is already fast enough passes at once, and that red
  shows it can fail.
