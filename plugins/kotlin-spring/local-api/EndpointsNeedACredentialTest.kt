package {{package}}.localapi

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.http.HttpMethod
import org.springframework.http.HttpStatus
import org.springframework.test.web.servlet.assertj.MockMvcTester
import org.springframework.web.servlet.mvc.method.RequestMappingInfoHandlerMapping

/**
 * Every endpoint a controller or the actuator maps, a new one too, refuses a request with no credential
 * (skrymer-ai ADR 0034). A functional route isn't listed here; `CodeRulesTest` refuses any `permitAll`.
 */
@SpringBootTest
@AutoConfigureMockMvc
class EndpointsNeedACredentialTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Autowired
    lateinit var mappings: List<RequestMappingInfoHandlerMapping>

    @Test
    fun `every mapped endpoint refuses a request with no credential`() {
        // Given every method and path the app's controllers and the actuator map, one naming no method with each
        val endpoints = mappings.flatMap { it.handlerMethods.keys }.flatMap { mapping ->
            val methods = mapping.methodsCondition.methods.map { it.asHttpMethod() }.ifEmpty { EVERY_METHOD }
            methods.flatMap { method -> mapping.patternValues.map { method to it.replace(VARIABLE, "1") } }
        }

        // When each is requested from the app's own host with no credential
        val open = endpoints.filter { (method, path) ->
            val result = mvc.method(method).uri(path).with(localCaller(null)).exchange()
            result.response.status != HttpStatus.UNAUTHORIZED.value()
        }

        // Then each answers 401: one that doesn't is open to any program on the machine
        assertThat(endpoints).isNotEmpty()
        assertThat(open)
            .describedAs("endpoints open without a credential: remove their permitAll; a script brings the API key")
            .isEmpty()
    }

    private companion object {
        /** The methods Spring Security's firewall lets through; it answers any other with 400. */
        val EVERY_METHOD = listOf(
            HttpMethod.GET,
            HttpMethod.HEAD,
            HttpMethod.POST,
            HttpMethod.PUT,
            HttpMethod.PATCH,
            HttpMethod.DELETE,
            HttpMethod.OPTIONS,
        )

        /** A path's variable or wildcard, which any one segment fills. */
        val VARIABLE = Regex("\\{[^}]*}|\\*+")
    }
}
