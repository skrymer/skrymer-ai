package {{package}}.localapi

import {{package}}.Application
import java.net.BindException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.boot.builder.SpringApplicationBuilder
import org.springframework.boot.web.server.PortInUseException
import org.springframework.core.env.StandardEnvironment
import org.springframework.core.env.SystemEnvironmentPropertySource
import org.springframework.core.io.ClassPathResource
import org.springframework.core.io.support.PropertiesLoaderUtils

/**
 * Where the local API's tokens come from (skrymer-ai ADR 0034): the environment variables the
 * desktop shell sets outrank every properties file, so no profile, the dev one included, can put
 * its fixed tokens in place of the shell's random ones. And where its port comes from in the tests: the
 * test classpath's test-local-api.properties asks for a free one, so the tests pass while the app runs.
 */
class LocalApiEnvironmentTest {
    @Test
    fun `the shell's tokens in the environment win over the dev profile's, even with the dev profile active`() {
        // Given the dev profile active, as a shell that ran just up might pass on, and the shell's tokens
        val environment = StandardEnvironment().apply {
            propertySources.replace(
                StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME,
                SystemEnvironmentPropertySource(
                    StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME,
                    mapOf(
                        "SPRING_PROFILES_ACTIVE" to "dev",
                        "APP_LOCALAPI_UITOKEN" to "random-ui-token",
                        "APP_LOCALAPI_SHELLTOKEN" to "random-shell-token",
                        // <postgres>
                        // The binaries the app's PostgreSQL runs from, as Gradle names them.
                        "APP_POSTGRES_BINARIES" to System.getenv("APP_POSTGRES_BINARIES"),
                        // </postgres>
                    ),
                ),
            )
        }

        // When the app starts in it
        val properties = SpringApplicationBuilder(Application::class.java)
            .environment(environment)
            .run()
            .use { it.getBean(LocalApiProperties::class.java) }

        // Then the dev profile was active, yet the tokens are the environment's
        assertThat(environment.activeProfiles).contains("dev")
        assertThat(properties.uiToken).isEqualTo("random-ui-token")
        assertThat(properties.shellToken).isEqualTo("random-shell-token")
    }

    @Test
    fun `the app in the tests starts on a free port, though another process holds the configured one`() {
        // Given the port the app binds when the tests set none, held on the loopback address, as a running app holds it
        val configured = configuredPort()
        val holder = hold(configured)

        // When the app starts with no port argument
        val port = holder.use {
            runCatching {
                SpringApplicationBuilder(Application::class.java).run()
                    .use { it.environment.getRequiredProperty("local.server.port", Int::class.java) }
            }.getOrElse { failure ->
                if (generateSequence(failure, Throwable::cause).none { it is PortInUseException }) throw failure
                val rule = "the tests bound the configured port $configured; server.port=0 must outrank it"
                throw AssertionError(rule, failure)
            }
        }

        // Then it took another port, not the held one
        assertThat(port).isNotEqualTo(configured)
    }
}

/** Spring Boot's port when nothing sets server.port. */
private const val SPRING_DEFAULT_PORT = 8080

private val LOOPBACK: InetAddress = InetAddress.getByName("127.0.0.1")

/**
 * The port the app binds when the tests set none: application.properties' server.port, its
 * placeholders resolved where they can be, else Spring Boot's default.
 */
private fun configuredPort(): Int =
    PropertiesLoaderUtils.loadProperties(ClassPathResource("application.properties"))
        .getProperty("server.port")
        ?.let(StandardEnvironment()::resolvePlaceholders)?.trim()?.toIntOrNull()
        ?: SPRING_DEFAULT_PORT

/**
 * A socket holding [port] on the loopback address, or none when a process already listens there,
 * as the running app does: held either way, or the test fails.
 */
private fun hold(port: Int): ServerSocket? =
    try {
        ServerSocket(port, 1, LOOPBACK)
    } catch (taken: BindException) {
        val listening = runCatching { Socket(LOOPBACK, port).close() }.isSuccess
        if (!listening) throw AssertionError("could not hold port $port", taken)
        null
    }
