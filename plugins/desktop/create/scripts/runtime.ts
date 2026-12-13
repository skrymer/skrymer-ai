/**
 * The JDK modules jdeps can't see the app needs, since they're reached only by reflection or
 * service loading, so the bundled runtime always has them (skrymer-ai ADR 0032). A module the app
 * comes to need that way is added here, with why.
 */
export const FLOOR = [
  // Jackson's XML and DOM support, which jdeps misses (https://github.com/maxenceng/lazyclaude/issues/128).
  "java.xml",
  // java.beans, which Spring's and Jackson's property introspection loads.
  "java.desktop",
  // JNDI, which Spring's environment, Tomcat and Logback look up.
  "java.naming",
  // JMX, for Spring Boot's admin MBeans, HikariCP's pool and the actuator's metrics.
  "java.management",
  "jdk.management",
  // sun.misc.Unsafe and sun.misc.Signal, which libraries reach by reflection.
  "jdk.unsupported",
  // java.lang.instrument, which Spring's load-time weaving checks for.
  "java.instrument",
  // JDBC, for the database driver, HikariCP, Flyway and jOOQ.
  "java.sql",
  // java.util.logging, which Tomcat logs through and jul-to-slf4j bridges.
  "java.logging",
  // The CLDR data for every locale but English, which java.base reaches through a service, so
  // dates, numbers and currencies format in the user's language
  // (https://docs.oracle.com/en/java/javase/25/docs/api/jdk.localedata/module-summary.html).
  "jdk.localedata",
  // The charsets beyond the standard ones in java.base, such as the CJK and IBM encodings, which
  // Charset.forName finds through a service (https://docs.oracle.com/en/java/javase/25/docs/api/jdk.charsets/module-summary.html).
  "jdk.charsets",
]

/** The JDK the runtime is linked from: 26's jlinked runtime can't load its own AOT cache (helidon#11346). */
export const RUNTIME_MAJOR = 25

/** The major version in [version], jlink's --version, refused unless it is RUNTIME_MAJOR. */
export function jdkMajor(version: string): number {
  const major = Number(/^(\d+)/.exec(version.trim())?.[1])
  if (major !== RUNTIME_MAJOR)
    throw new Error(
      `the runtime is linked from JDK ${RUNTIME_MAJOR}, not ${version.trim()}: JDK 26's jlinked runtime can't load its own AOT cache (https://github.com/helidon-io/helidon/issues/11346). Run under mise, which pins temurin-${RUNTIME_MAJOR}.`
    )
  return major
}

/**
 * The runtime's modules: the JDK modules in [jdeps]' answer, its last line, with the FLOOR, each
 * once and sorted. jdeps also names the modules of libraries it couldn't find, such as jOOQ's
 * optional r2dbc.spi, which no JDK has, so only java.* and jdk.* modules are kept.
 */
export function runtimeModules(jdeps: string): string[] {
  const answer = jdeps.trim().split("\n").at(-1) ?? ""
  const found = answer.split(",").filter((name) => /^(java|jdk)\./.test(name))
  return [...new Set([...found, ...FLOOR])].sort()
}

/**
 * jdeps' arguments that print the JDK modules [jars] need, the extracted app's jar and its
 * libraries in [lib]. The libraries go on the module path, not the class path: jOOQ, Tomcat,
 * Jackson, HikariCP and Logback are modular jars, which jdeps resolves as modules, and fails on
 * when the modules they require aren't on the module path.
 */
export const jdepsArgs = (lib: string, jars: string[]) => [
  "--module-path",
  lib,
  "--multi-release",
  String(RUNTIME_MAJOR),
  "--ignore-missing-deps",
  "--print-module-deps",
  "-q",
  ...jars,
]

/**
 * jlink's arguments that link [modules] into [output], with no debug symbols, headers or man
 * pages. Nothing is compressed, so classes load without inflating, and the native commands
 * stay, since bin/java is one of them.
 */
export const jlinkArgs = (modules: string[], output: string) => [
  "--add-modules",
  modules.join(","),
  "--strip-debug",
  "--no-header-files",
  "--no-man-pages",
  "--output",
  output,
]
