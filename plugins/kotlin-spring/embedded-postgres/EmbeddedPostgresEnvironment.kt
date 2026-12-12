package {{package}}.database

import java.nio.file.Path
import org.springframework.boot.EnvironmentPostProcessor
import org.springframework.boot.SpringApplication
import org.springframework.core.env.ConfigurableEnvironment
import org.springframework.core.env.MapPropertySource

/**
 * Starts the app's PostgreSQL once the environment is ready, before any data source is made, and
 * points the data source at it: its cluster under `postgres` in `app.data-dir`, its binaries the
 * folder `app.postgres.binaries` names, which the desktop shell passes as APP_POSTGRES_BINARIES and
 * Gradle's bootRun and test tasks pass from the download they share (skrymer-ai ADR 0037). Spring
 * Boot runs it from META-INF/spring.factories for every context, the app's and every test's, slices
 * included. [EmbeddedPostgresContext] hands the server to the context, which stops it on close.
 */
class EmbeddedPostgresEnvironment : EnvironmentPostProcessor {
    override fun postProcessEnvironment(environment: ConfigurableEnvironment, application: SpringApplication) {
        val binaries = environment.getProperty(BINARIES)?.takeIf { it.isNotBlank() }
            ?: throw EmbeddedPostgresException(
                "$BINARIES, or APP_POSTGRES_BINARIES, names no folder of PostgreSQL's binaries: " +
                    "run the app through Gradle (bootRun, test), which downloads them, " +
                    "or the desktop shell, which passes the ones it ships",
            )
        val home = Path.of(environment.getProperty("app.data-dir", "./data"), "postgres").toAbsolutePath().normalize()
        val lease = Clusters.jvm.lease(Path.of(binaries).toAbsolutePath().normalize(), home)
        environment.propertySources.addFirst(
            MapPropertySource(
                SOURCE,
                mapOf(
                    "spring.datasource.url" to lease.server.url,
                    "spring.datasource.username" to lease.server.username,
                    "spring.datasource.password" to lease.server.password,
                    LEASE to lease,
                ),
            ),
        )
    }

    companion object {
        const val BINARIES = "app.postgres.binaries"

        /** The property source the server's connection is in, and the key its lease is kept under for the context. */
        internal const val SOURCE = "embeddedPostgres"
        internal const val LEASE = "embedded-postgres.lease"
    }
}
