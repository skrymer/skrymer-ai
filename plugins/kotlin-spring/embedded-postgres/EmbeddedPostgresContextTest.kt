package {{package}}.database

import {{package}}.Application
import com.zaxxer.hikari.HikariDataSource
import java.util.UUID
import org.assertj.core.api.Assertions.assertThat
import org.jooq.SQLDialect
import org.jooq.impl.DSL
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.SmartInitializingSingleton
import org.springframework.boot.builder.SpringApplicationBuilder
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration

/**
 * How the app runs its PostgreSQL (skrymer-ai ADR 0037): started as the environment is ready, so the
 * data source connects to it, and stopped once the context closes, after the data source.
 */
class EmbeddedPostgresContextTest {
    @Test
    fun `the app starts its PostgreSQL for the data source, and stops it after the data source when it closes`() {
        // Given a data folder of its own
        val dataDir = dataDir("context")

        // When the app starts on it, and closes
        val app = SpringApplicationBuilder(Application::class.java).run("--server.port=0", "--app.data-dir=$dataDir")
        val server = app.getBean(Lease::class.java).server
        val dataSource = app.getBean(HikariDataSource::class.java)
        val answered = dataSource.connection.use { DSL.using(it, SQLDialect.POSTGRES).selectOne().fetch().isNotEmpty }
        app.close()

        // Then the data source was the server's, which stopped once the data source had closed
        assertThat(dataSource.jdbcUrl).isEqualTo(server.url)
        assertThat(answered).isTrue()
        assertThat(dataSource.isClosed).isTrue()
        assertThat(server.isRunning).isFalse()
        assertThat(ProcessHandle.of(server.pid).map { it.isAlive }.orElse(false)).isFalse()
    }

    @Test
    fun `a training run of the AOT cache, which halts the JVM once the context is refreshed, has stopped it by then`() {
        // Given a data folder of its own
        val dataDir = dataDir("training")

        // When the app starts as the training run does, its exit named where only the environment reads it, not Spring
        val app = SpringApplicationBuilder(Application::class.java)
            .run("--server.port=0", "--app.data-dir=$dataDir", "--spring.context.exit=onRefresh")
        val server = app.getBean(Lease::class.java).server
        val stopped = !server.isRunning
        app.close()

        // Then its PostgreSQL stopped before the context's refresh ended, where the run halts
        assertThat(stopped).isTrue()
    }

    @Test
    fun `a training run stops it only after the app's own beans have finished starting on it`() {
        // Given a bean of the app's that queries the database once every singleton is made, as a cache warmer does
        val dataDir = dataDir("warmer")

        // When the app starts as the training run does
        val app = SpringApplicationBuilder(Application::class.java, Warmer::class.java)
            .run("--server.port=0", "--app.data-dir=$dataDir", "--spring.context.exit=onRefresh")
        val warmed = app.getBean(Warmer::class.java).warmed
        app.close()

        // Then the bean's query was answered: the server was still running when it ran
        assertThat(warmed).isTrue()
    }

    /** A data folder of its own for a test about [what], in the run's folder, which Gradle names in app.data-dir. */
    private fun dataDir(what: String) =
        "${System.getProperty("app.data-dir", "build/test-data/default")}/$what-${UUID.randomUUID()}"

    /** A bean that queries the database once every singleton is made, recording whether it was answered. */
    @Configuration(proxyBeanMethods = false)
    class Warmer {
        var warmed = false

        @Bean
        fun warm(dataSource: HikariDataSource) = SmartInitializingSingleton {
            warmed = runCatching {
                dataSource.connection.use { DSL.using(it, SQLDialect.POSTGRES).selectOne().fetch().isNotEmpty }
            }.getOrDefault(false)
        }
    }
}
