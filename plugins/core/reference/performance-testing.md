# Performance testing

How a test pins a latency target from the architecture ADR's *Quality attributes*. A stack pack's
test playbook gives the recipe for its stack. Load, stress and soak testing are not covered here.

## Pick the tool from the recorded targets

| The ADR records | The test |
| --- | --- |
| A latency target that names no rate ("p95 under 300 ms"), also when the expected throughput is recorded beside it | A tagged test in the stack's own test runner |
| A target that must hold at a rate or concurrency ("p95 under 300 ms at 50 requests a second") | A load tool whose thresholds fail the run: Gatling's assertions on the JVM ([docs](https://docs.gatling.io/concepts/assertions/)), k6's thresholds elsewhere, such as `p(95)<200` ([docs](https://grafana.com/docs/k6/latest/using-k6/thresholds/)) |
| Neither, but a profile named one hot method | A microbenchmark of that method: JMH on the JVM, in a project of its own, as its authors advise ([README](https://github.com/openjdk/jmh#readme)). Never for an endpoint's latency |

A load tool sends calls at the same time. One user's latency needs none of that.

## Keep it out of the fast loop

The seed is large and every call is made hundreds of times, so in the fast suite it slows each TDD
cycle, and in mutation testing each mutant. Give it a tag and a task of its own, leave that tag out
of the default test task and of mutation testing, and run the task in the project's check and in CI.

## Measure where the target says

- "At the backend" means over HTTP, on a real port, through the real guards and serialisation. A
  timed service or query leaves out part of what the target covers.
- Seed the volume the ADR records, in batches, through the repository port. A query that is fast over
  a hundred rows shows nothing about a million. When the ADR records no volume, ask for one.
- Assert that every timed call succeeded. An error is often the fastest answer.

## Measure the same way each time

1. **Warm up first.** Make some calls that aren't counted. The first ones pay for class loading, the
   JIT compiler and empty caches ([Oracle](https://www.oracle.com/technical-resources/articles/java/architect-benchmarking.html)).
2. **Then time a fixed number of calls,** one after another: 200, so that p99 has slower calls above it.
3. **Take each percentile by nearest rank:** sort the samples, and take the one at `ceil(p / 100 × n)`,
   counted from 1.
4. **Assert the percentiles the target names,** p95 and p99, and never the average. Latency has a long
   tail, which an average hides ([ClickHouse](https://clickhouse.com/resources/engineering/percentiles-vs-averages),
   [Dan Luu](https://danluu.com/latency-pitfalls/)).
5. **Print the percentiles in the failure,** so whoever reads it sees by how much it missed.

## When it fails

The threshold is the ADR's target, never a number loosened until it passes. CI runners are shared and
noisy, so a failure may not be the code's. Read the printed percentiles and run the task again on your
own machine: a miss there too is a regression. Never retry in CI until it is green, and never add an
automatic retry. When the target can't be measured on the CI runner at all, say so to the developer,
since moving the target or the run is their decision.
