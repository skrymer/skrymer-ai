package {{package}}.localapi

import {{package}}.Application
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.boot.builder.SpringApplicationBuilder
import org.springframework.core.env.StandardEnvironment
import org.springframework.core.env.SystemEnvironmentPropertySource

/**
 * Where the local API's tokens come from (skrymer-ai ADR 0034): the environment variables the
 * desktop shell sets outrank every properties file, so no profile, the dev one included, can put
 * its fixed tokens in place of the shell's random ones.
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
            .properties("server.port=0")
            .run()
            .use { it.getBean(LocalApiProperties::class.java) }

        // Then the dev profile was active, yet the tokens are the environment's
        assertThat(environment.activeProfiles).contains("dev")
        assertThat(properties.uiToken).isEqualTo("random-ui-token")
        assertThat(properties.shellToken).isEqualTo("random-shell-token")
    }
}
