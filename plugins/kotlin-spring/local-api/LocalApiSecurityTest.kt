package {{package}}.localapi

import java.security.MessageDigest
import java.util.HexFormat
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpMethod
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.test.web.servlet.assertj.MockMvcTester
import org.springframework.test.web.servlet.assertj.MvcTestResult
import tools.jackson.databind.json.JsonMapper

/**
 * The local API's guards, through the whole filter chain: the Host and Origin checks, the UI's
 * per-launch token, the shell's own, and the API key external callers use (skrymer-ai ADR 0034).
 * Every request goes through [localCaller], as an endpoint's test sends it.
 */
@SpringBootTest
@AutoConfigureMockMvc
class LocalApiSecurityTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Autowired
    lateinit var jdbc: JdbcClient

    @Autowired
    lateinit var keys: ApiKeys

    private val json = JsonMapper()

    @Test
    fun `a request for a host other than the loopback port is refused, however it is authenticated`() {
        // Given a request a rebound DNS name sent, and one for the loopback address on another port
        val hosts = listOf("attacker.example:$TEST_PORT", "127.0.0.1:${TEST_PORT + 1}")

        // When each is sent with the UI's token
        val results = hosts.map { host -> health(TEST_UI_TOKEN, host = host) }

        // Then each is refused as misdirected
        results.forEach { assertThat(it).hasStatus(MISDIRECTED) }
    }

    @Test
    fun `the loopback address and localhost are both the backend's own host`() {
        // Given requests for 127.0.0.1 and localhost on the backend's port, in any case
        val hosts = listOf("127.0.0.1:$TEST_PORT", "localhost:$TEST_PORT", "LocalHost:$TEST_PORT")

        // When each is sent with the UI's token
        val results = hosts.map { host -> health(TEST_UI_TOKEN, host = host) }

        // Then each is answered
        results.forEach { assertThat(it).hasStatusOk() }
    }

    @Test
    fun `a request from a foreign origin is refused, its preflight too, with no CORS header`() {
        // Given a page on another site, an opaque origin, and a preflight from that site
        val page = health(TEST_UI_TOKEN, origin = "https://attacker.example")
        val opaque = health(TEST_UI_TOKEN, origin = "null")
        val preflight = mvc.options().uri(HEALTH).with(localCaller(null))
            .header(HttpHeaders.ORIGIN, "https://attacker.example")
            .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
            .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "authorization")
            .exchange()

        // When their answers are read

        // Then each is forbidden, and none allows the origin
        listOf(page, opaque, preflight).forEach {
            assertThat(it).hasStatus(FORBIDDEN)
            assertThat(it).doesNotContainHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)
        }
    }

    @Test
    fun `the app's own origin is accepted`() {
        // Given a call the app:// handler forwarded, carrying the app's origin

        // When it is sent with the UI's token
        val result = health(TEST_UI_TOKEN, origin = "app://app")

        // Then it is answered
        assertThat(result).hasStatusOk()
    }

    @Test
    fun `a request with no credentials, or a wrong token or key, is refused`() {
        // Given a key generated, and requests without credentials, with a wrong token and with a wrong key
        generate()
        val tokens = listOf(null, "not-the-ui-token", "api_${"x".repeat(43)}")

        // When each calls the API, and one sends basic credentials instead
        val results = tokens.map { health(it) } + healthWith("Basic dWk6dG9rZW4=")

        // Then each is unauthorised, and told to bring a bearer credential
        results.forEach {
            assertThat(it).hasStatus(UNAUTHORIZED)
            assertThat(it).headers().hasValue(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
        }
    }

    @Test
    fun `the UI's token is accepted, and health says no more than UP`() {
        // Given the token the shell passed the backend

        // When the shell asks for health with it
        val result = health(TEST_UI_TOKEN)

        // Then it is answered UP, with neither the components nor their details
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().extractingPath("$.status").isEqualTo("UP")
        assertThat(result).bodyJson().doesNotHavePath("$.components")
        assertThat(result).bodyJson().doesNotHavePath("$.details")
    }

    @Test
    fun `no API key exists until the user generates one`() {
        // Given no key generated yet
        jdbc.sql("DELETE FROM api_key").update()

        // When the shell asks whether one exists
        val result = apiKey(HttpMethod.GET, TEST_SHELL_TOKEN)

        // Then none does
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"exists":false,"prefix":null,"createdAt":null}""")
    }

    @Test
    fun `a script with the API key and no origin is accepted`() {
        // Given a key generated
        val key = generate()

        // When a script calls the API with it, sending no Origin
        val result = health(key)

        // Then it is answered
        assertThat(result).hasStatusOk()
    }

    @Test
    fun `a regenerated key replaces the old one, which is refused from then on`() {
        // Given a key generated
        val old = generate()

        // When the key is regenerated
        val new = generate()

        // Then the new key is accepted, the old one refused, and the shell sees the new one's prefix
        assertThat(new).isNotEqualTo(old)
        assertThat(health(new)).hasStatusOk()
        assertThat(health(old)).hasStatus(UNAUTHORIZED)
        val status = apiKey(HttpMethod.GET, TEST_SHELL_TOKEN)
        assertThat(status).bodyJson().extractingPath("$.prefix").isEqualTo(new.take(PREFIX_LENGTH))
        assertThat(status).bodyJson().extractingPath("$.exists").isEqualTo(true)
    }

    @Test
    fun `only the key's SHA-256 and a short prefix are stored, never the key`() {
        // Given a key generated
        val key = generate()

        // When the stored row is read
        val row = jdbc.sql("SELECT * FROM api_key").query().singleRow()

        // Then it holds the key's hash and its first characters, and the key nowhere
        val sha256 = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())
        assertThat(row["sha256"]).isEqualTo(HexFormat.of().formatHex(sha256))
        assertThat(row["prefix"]).isEqualTo(key.take(PREFIX_LENGTH))
        assertThat(row.values.map { it.toString() }).noneMatch { it.contains(key) }
        assertThat(key).matches("api_[A-Za-z0-9_-]{43}")
    }

    @Test
    fun `an external caller can neither see nor regenerate the key`() {
        // Given a key generated
        val key = generate()

        // When a script with it asks for the key's status, and to regenerate it
        val status = apiKey(HttpMethod.GET, key)
        val regenerate = apiKey(HttpMethod.POST, key)

        // Then both are forbidden, and the key still works
        assertThat(status).hasStatus(FORBIDDEN)
        assertThat(regenerate).hasStatus(FORBIDDEN)
        assertThat(health(key)).hasStatusOk()
    }

    @Test
    fun `the UI's token, which the shell adds to the renderer's calls, can neither see nor regenerate the key`() {
        // Given a key generated, as the shell's own window asks for one
        val key = generate()

        // When a call with the UI's token, as app:// or the dev server's proxy forwards one, asks for the key
        val status = apiKey(HttpMethod.GET, TEST_UI_TOKEN)
        val regenerate = apiKey(HttpMethod.POST, TEST_UI_TOKEN)

        // Then both are forbidden, and the key is unchanged
        assertThat(status).hasStatus(FORBIDDEN)
        assertThat(regenerate).hasStatus(FORBIDDEN)
        assertThat(health(key)).hasStatusOk()
    }

    @Test
    fun `the shell's own token calls the rest of the API as well`() {
        // Given the token the shell keeps for its own calls

        // When the shell asks for health with it, as it waits for the backend
        val result = health(TEST_SHELL_TOKEN)

        // Then it is answered
        assertThat(result).hasStatusOk()
    }

    @Test
    fun `the key is checked against its hash in memory, which regenerating replaces, not the database's`() {
        // Given a key generated, then its row deleted behind the app's back
        val old = generate()
        jdbc.sql("DELETE FROM api_key").update()

        // When a script calls with the key, and the key is then regenerated
        val cached = health(old)
        val new = generate()

        // Then the key was still accepted from memory, and after regenerating only the new one is
        assertThat(cached).hasStatusOk()
        assertThat(keys.matches(new)).isTrue()
        assertThat(keys.matches(old)).isFalse()
    }

    /** Health, asked with [token] for [host], from [origin] when there is one. */
    private fun health(token: String?, host: String = LOOPBACK, origin: String? = null): MvcTestResult {
        var request = mvc.get().uri(HEALTH).with(localCaller(token, host))
        if (origin != null) request = request.header(HttpHeaders.ORIGIN, origin)
        return request.exchange()
    }

    /** Health, asked with the raw [authorization] header, for one that isn't a bearer token. */
    private fun healthWith(authorization: String) =
        mvc.get().uri(HEALTH).with(localCaller(null)).header(HttpHeaders.AUTHORIZATION, authorization).exchange()

    /** The API key's endpoint, called with [method] and [token]. */
    private fun apiKey(method: HttpMethod, token: String) =
        mvc.method(method).uri(API_KEY).with(localCaller(token)).exchange()

    /** A new API key, generated as the shell asks for one, with its own token. */
    private fun generate(): String {
        val result = apiKey(HttpMethod.POST, TEST_SHELL_TOKEN)
        assertThat(result).hasStatusOk()
        return json.readTree(result.response.contentAsString).get("key").asString()
    }
}

private const val LOOPBACK = "127.0.0.1:$TEST_PORT"
private const val HEALTH = "/api/actuator/health"
private const val API_KEY = "/api/auth/api-key"
private const val PREFIX_LENGTH = 12
private const val MISDIRECTED = 421
private const val FORBIDDEN = 403
private const val UNAUTHORIZED = 401
