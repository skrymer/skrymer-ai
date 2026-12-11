import { javaArgs } from "../src/main/backend.ts"

/**
 * Spring's training option: the app exits once its context has refreshed, every singleton made
 * and no lifecycle started, so no request is needed to train it
 * (https://docs.spring.io/spring-framework/reference/integration/aot-cache.html).
 */
const EXIT_ON_REFRESH = "-Dspring.context.exit=onRefresh"

/** Where the training runs: the packaged [jar], the [aotCache] to write or read, and a throwaway [dataDir]. */
type Training = { jar: string; aotCache: string; dataDir: string }

/**
 * The training run's arguments: the app's own, on any port, writing [aotCache] in one step
 * (JEP 514, https://openjdk.org/jeps/514). The cache only holds when the options match the
 * app's later runs, so they're built by the shell's own javaArgs.
 */
export const trainingArgs = ({ jar, aotCache, dataDir }: Training) =>
  javaArgs({
    jar,
    port: 0,
    dataDir,
    jvm: [`-XX:AOTCacheOutput=${aotCache}`, EXIT_ON_REFRESH],
  })

/**
 * The check's arguments: the same run on [aotCache], with AOTMode=on, which fails the JVM when
 * the cache can't be used, where the default only warns and starts without it
 * (https://inside.java/2026/01/09/run-aot-cache).
 */
export const checkArgs = ({ jar, aotCache, dataDir }: Training) =>
  javaArgs({
    jar,
    port: 0,
    dataDir,
    aotCache,
    jvm: ["-XX:AOTMode=on", EXIT_ON_REFRESH],
  })

/**
 * A measured start's arguments: the app's run on [port], on [aotCache] demanded with AOTMode=on
 * when [cached], so a cache the JVM rejects fails the start rather than being timed as cached,
 * else with no cache at all.
 */
export const startupArgs = ({
  jar,
  aotCache,
  dataDir,
  port,
  cached,
}: Training & { port: number; cached: boolean }) =>
  cached
    ? javaArgs({ jar, port, dataDir, aotCache, jvm: ["-XX:AOTMode=on"] })
    : javaArgs({ jar, port, dataDir })

/** The middle of [values], or the mean of the two middle ones. */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** The milliseconds Spring's "Started … in N seconds" line in [log] gives, if it has one. */
export function startedIn(log: string): number | undefined {
  const seconds = /Started \S+ in ([\d.]+) seconds/.exec(log)?.[1]
  return seconds === undefined ? undefined : Math.round(Number(seconds) * 1000)
}
