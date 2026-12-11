package {{package}}

import java.nio.file.Files
import java.nio.file.Path
import org.springframework.boot.EnvironmentPostProcessor
import org.springframework.boot.SpringApplication
import org.springframework.core.env.ConfigurableEnvironment

/**
 * Creates the folder of the SQLite file `spring.datasource.url` names once the environment is ready,
 * before any data source connects: the driver creates a missing database file, but not a missing
 * folder. Spring Boot runs it from META-INF/spring.factories for every context, the app's and every
 * test's, slices included. An in-memory or `file:` URI database is left to the driver.
 */
class SqliteDataDirectory : EnvironmentPostProcessor {
    override fun postProcessEnvironment(environment: ConfigurableEnvironment, application: SpringApplication) {
        folderOf(environment.getProperty("spring.datasource.url"))?.let(Files::createDirectories)
    }

    private fun folderOf(url: String?): Path? {
        val file = url?.takeIf { it.startsWith(PREFIX) }?.removePrefix(PREFIX)?.substringBefore('?')
        return file?.takeUnless { it.isEmpty() || it.startsWith("file:") || it == ":memory:" }
            ?.let { Path.of(it).toAbsolutePath().parent }
    }

    private companion object {
        const val PREFIX = "jdbc:sqlite:"
    }
}
