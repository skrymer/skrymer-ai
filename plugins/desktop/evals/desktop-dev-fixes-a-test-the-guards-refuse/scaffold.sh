#!/usr/bin/env bash
# Initech's desktop app, as the desktop pack scaffolds it: the Spring Boot backend in backend/ with
# its local API guards (the Host and Origin checks, the UI and shell tokens and the API key) as kotlin-spring
# writes them for a desktop stack, an orders module with a service, a controller and the
# controller's test, the shell's README, and the SPA's Vite config. Nothing is installed.
set -euo pipefail
mkdir -p desktop frontend backend/src/main/resources/config backend/src/main/resources/db/migration \
  backend/src/test/kotlin/com/initech/desk/localapi \
  backend/src/main/kotlin/com/initech/desk/localapi backend/src/main/kotlin/com/initech/desk/orders/domain backend/src/main/kotlin/com/initech/desk/orders/service backend/src/main/kotlin/com/initech/desk/orders/api \
  backend/src/test/kotlin/com/initech/desk/orders/api
cat > backend/src/main/kotlin/com/initech/desk/localapi/LocalApiProperties.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import org.springframework.boot.context.properties.ConfigurationProperties

/**
 * The local API's settings (skrymer-ai ADR 0034): [uiToken], the per-launch token the desktop shell
 * adds to the renderer's calls; [shellToken], the one it keeps for its own, which alone manages the
 * API key; and [allowedOrigins], the only origins a request may come from when it names one. The
 * shell passes both tokens in environment variables, APP_LOCALAPI_UITOKEN and
 * APP_LOCALAPI_SHELLTOKEN, never on the command line, where `ps` shows them; environment variables
 * outrank every properties file, so no profile can replace them. A blank token accepts no caller.
 */
@ConfigurationProperties("app.local-api")
data class LocalApiProperties(
    val uiToken: String = "",
    val shellToken: String = "",
    val allowedOrigins: List<String> = listOf("app://app"),
)
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/localapi/LocalRequestFilter.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.web.filter.OncePerRequestFilter

/**
 * Refuses, before anything else runs, a request not addressed to the backend itself or sent from a
 * page other than the app's (skrymer-ai ADR 0034):
 * - its Host must be 127.0.0.1 or localhost on the port the request arrived on, else it is answered
 *   421 Misdirected Request (RFC 9110, section 7.4). A page whose own name was rebound to the loopback
 *   address sends its own name, so this is the guard against DNS rebinding;
 * - its Origin, when it has one, must be one of [allowedOrigins], else it is answered 403, as the MCP
 *   specification requires of a local server. A script sends none, and is judged by its key alone.
 *
 * Never widen either: a new client authenticates, it doesn't need another host or origin.
 */
class LocalRequestFilter(private val allowedOrigins: Set<String>) : OncePerRequestFilter() {
    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val origin = request.getHeader(HttpHeaders.ORIGIN)
        when {
            !ownHost(request) -> refuse(response, HttpStatus.MISDIRECTED_REQUEST, FOREIGN_HOST)
            origin != null && origin !in allowedOrigins -> refuse(response, HttpStatus.FORBIDDEN, FOREIGN_ORIGIN)
            else -> chain.doFilter(request, response)
        }
    }

    /** Whether the Host is the loopback address or localhost, on the port the connection came in on. */
    private fun ownHost(request: HttpServletRequest): Boolean {
        val host = request.getHeader(HttpHeaders.HOST)?.lowercase() ?: return false
        return host in LOOPBACK_NAMES.map { "$it:${request.localPort}" }
    }

    private fun refuse(response: HttpServletResponse, status: HttpStatus, why: String) {
        response.status = status.value()
        response.contentType = "text/plain;charset=UTF-8"
        response.writer.write(why)
    }

    private companion object {
        val LOOPBACK_NAMES = listOf("127.0.0.1", "localhost")
        const val FOREIGN_HOST = "This server answers only for 127.0.0.1 and localhost."
        const val FOREIGN_ORIGIN = "Requests from this origin are refused."
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/localapi/Caller.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import org.springframework.security.authentication.AbstractAuthenticationToken
import org.springframework.security.core.authority.SimpleGrantedAuthority

/**
 * Who may call the local API: the desktop shell itself, the app's own UI through the shell, or an
 * external caller with the API key. Only the shell manages the key.
 */
enum class Caller {
    SHELL,
    UI,
    API_KEY,
}

/** A bearer credential as presented, before it is checked. */
class BearerCredential(val value: String) : AbstractAuthenticationToken(emptyList()) {
    override fun getCredentials() = value

    override fun getPrincipal() = null
}

/** A [caller] whose credential checked out, granted its name as its one authority. */
class AuthenticatedCaller(val caller: Caller) :
    AbstractAuthenticationToken(listOf(SimpleGrantedAuthority(caller.name))) {
    init {
        isAuthenticated = true
    }

    override fun getCredentials() = null

    override fun getPrincipal() = caller.name
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/localapi/LocalCredentials.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import java.security.MessageDigest
import org.springframework.security.authentication.AuthenticationProvider
import org.springframework.security.authentication.BadCredentialsException
import org.springframework.security.core.Authentication
import org.springframework.stereotype.Component

/**
 * Checks a bearer credential: the shell's own token, the UI's, else the API key. Every comparison
 * takes the same time however much of the credential matches (`MessageDigest.isEqual`), so its
 * bytes can't be guessed one at a time. Being an AuthenticationProvider bean, it also keeps Spring
 * Boot from adding its default user with a generated password.
 */
@Component
class LocalCredentials(properties: LocalApiProperties, private val keys: ApiKeys) : AuthenticationProvider {
    private val shellToken = properties.shellToken.bytesOrNull()
    private val uiToken = properties.uiToken.bytesOrNull()

    override fun authenticate(authentication: Authentication): Authentication {
        val presented = (authentication as BearerCredential).value.toByteArray()
        return when {
            same(presented, shellToken) -> AuthenticatedCaller(Caller.SHELL)
            same(presented, uiToken) -> AuthenticatedCaller(Caller.UI)
            keys.matches(presented) -> AuthenticatedCaller(Caller.API_KEY)
            else -> throw BadCredentialsException("Neither the shell's token, the UI's nor the API key")
        }
    }

    private fun same(presented: ByteArray, token: ByteArray?) = token != null && MessageDigest.isEqual(presented, token)

    private fun String.bytesOrNull() = takeIf { it.isNotBlank() }?.toByteArray()

    override fun supports(authentication: Class<*>) = BearerCredential::class.java.isAssignableFrom(authentication)
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/localapi/LocalApiSecurity.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import jakarta.servlet.DispatcherType
import jakarta.servlet.http.HttpServletRequest
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.security.authentication.ProviderManager
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.config.annotation.web.invoke
import org.springframework.security.config.http.SessionCreationPolicy
import org.springframework.security.web.AuthenticationEntryPoint
import org.springframework.security.web.SecurityFilterChain
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter
import org.springframework.security.web.authentication.AuthenticationConverter
import org.springframework.security.web.authentication.AuthenticationEntryPointFailureHandler
import org.springframework.security.web.authentication.AuthenticationFilter
import org.springframework.security.web.savedrequest.NullRequestCache
import org.springframework.security.web.session.DisableEncodeUrlFilter
import org.springframework.security.web.util.matcher.DispatcherTypeRequestMatcher

/**
 * The local API's guards (skrymer-ai ADR 0034), in the order a request meets them:
 * 1. [LocalRequestFilter]: the Host must be the backend's own and the Origin, if any, the app's.
 * 2. A bearer credential, the shell's token, the UI's or the API key, checked by [LocalCredentials].
 * 3. Every path needs one of them, health included, and the API key's own endpoints need the
 *    shell's: the UI's token, which the shell and the dev server's proxy add to the renderer's
 *    calls, never reaches them.
 *
 * A new endpoint is protected without a line here, and its tests send their requests through
 * `localCaller()`. Never `permitAll` a path, add a CORS configuration, or widen the hosts and
 * origins: the UI reaches the API through the shell, which adds its token, and scripts bring the
 * key. There are no sessions or cookies, so no CSRF to forge.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(LocalApiProperties::class)
class LocalApiSecurity {
    @Bean
    fun localApiFilterChain(
        http: HttpSecurity,
        properties: LocalApiProperties,
        credentials: LocalCredentials,
    ): SecurityFilterChain {
        val unauthorized = AuthenticationEntryPoint { _, response, _ ->
            response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
            response.sendError(HttpStatus.UNAUTHORIZED.value())
        }
        val bearer = AuthenticationFilter(ProviderManager(credentials), BearerConverter).apply {
            setSuccessHandler { _, _, _ -> }
            setFailureHandler(AuthenticationEntryPointFailureHandler(unauthorized))
        }
        http {
            csrf { disable() }
            httpBasic { disable() }
            formLogin { disable() }
            logout { disable() }
            requestCache { requestCache = NullRequestCache() }
            sessionManagement { sessionCreationPolicy = SessionCreationPolicy.STATELESS }
            exceptionHandling { authenticationEntryPoint = unauthorized }
            authorizeHttpRequests {
                // The error page of a request already refused, which shows nothing it didn't.
                authorize(DispatcherTypeRequestMatcher(DispatcherType.ERROR), permitAll)
                authorize("/api/auth/**", hasAuthority(Caller.SHELL.name))
                authorize(anyRequest, authenticated)
            }
            addFilterBefore<DisableEncodeUrlFilter>(LocalRequestFilter(properties.allowedOrigins.toSet()))
            addFilterBefore<AnonymousAuthenticationFilter>(bearer)
        }
        return http.build()
    }

    /** The credential in `Authorization: Bearer <credential>`, or none, leaving the request anonymous. */
    private object BearerConverter : AuthenticationConverter {
        override fun convert(request: HttpServletRequest): BearerCredential? =
            request.getHeader(HttpHeaders.AUTHORIZATION)
                ?.takeIf { it.startsWith(SCHEME, ignoreCase = true) }
                ?.let { BearerCredential(it.substring(SCHEME.length).trim()) }

        private const val SCHEME = "Bearer "
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/localapi/ApiKeys.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import com.initech.desk.jooq.tables.references.API_KEY
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.Base64
import java.util.HexFormat
import org.jooq.DSLContext
import org.springframework.stereotype.Service

/** Whether an API key exists, and if so its visible [prefix] and when it was made. */
data class ApiKeyStatus(val exists: Boolean, val prefix: String?, val createdAt: Instant?)

/** A key just generated: the only time [key] itself is ever seen. */
data class NewApiKey(val key: String, val prefix: String, val createdAt: Instant)

/**
 * The one API key external callers use (skrymer-ai ADR 0034). There's none until the user generates
 * one, so external access is off by default. A key is 256 random bits; only its SHA-256 and its
 * first characters are stored, and regenerating it replaces both, so the old key stops working at
 * once. A fast hash is enough for a key this random: no dictionary or brute force reaches it.
 *
 * The current hash is read from the database once, at the first check, and kept in memory, which
 * [generate] replaces as it writes the row, so a request costs no query. Each hash takes a
 * MessageDigest of its own, since one instance isn't safe to share between threads.
 */
@Service
class ApiKeys(private val dsl: DSLContext) {
    private val random = SecureRandom()

    /** The current key's hash, null until first read; a [Current] with no hash when there's no key. */
    @Volatile
    private var current: Current? = null

    fun status(): ApiKeyStatus {
        val row = dsl.selectFrom(API_KEY).fetchOne() ?: return ApiKeyStatus(false, null, null)
        return ApiKeyStatus(true, row.prefix, Instant.parse(row.createdAt))
    }

    /** A new key, replacing any before it, in the database and in memory alike. */
    fun generate(): NewApiKey {
        val secret = ByteArray(KEY_BYTES).also(random::nextBytes)
        val key = PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(secret)
        val created = Instant.now().truncatedTo(ChronoUnit.SECONDS)
        val prefix = key.take(VISIBLE)
        val sha256 = sha256(key.toByteArray())
        val hash = HexFormat.of().formatHex(sha256)
        synchronized(this) {
            dsl.insertInto(API_KEY)
                .set(API_KEY.ID, 1)
                .set(API_KEY.PREFIX, prefix)
                .set(API_KEY.SHA256, hash)
                .set(API_KEY.CREATED_AT, created.toString())
                .onConflict(API_KEY.ID)
                .doUpdate()
                .set(API_KEY.PREFIX, prefix)
                .set(API_KEY.SHA256, hash)
                .set(API_KEY.CREATED_AT, created.toString())
                .execute()
            current = Current(sha256)
        }
        return NewApiKey(key, prefix, created)
    }

    /** Whether [presented] is the current key, compared by hash in constant time. */
    fun matches(presented: String) = matches(presented.toByteArray())

    /** Whether the bytes [presented] are the current key's, compared by hash in constant time. */
    fun matches(presented: ByteArray): Boolean {
        val stored = (current ?: load()).sha256 ?: return false
        return MessageDigest.isEqual(sha256(presented), stored)
    }

    /** The hash in the database, read once and kept, unless [generate] got there first. */
    private fun load(): Current = synchronized(this) {
        current ?: Current(
            dsl.select(API_KEY.SHA256).from(API_KEY).fetchOne(API_KEY.SHA256)?.let(HexFormat.of()::parseHex),
        ).also { current = it }
    }

    private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)

    /** The current key's hash, or null when there's no key. */
    private class Current(val sha256: ByteArray?)

    private companion object {
        const val PREFIX = "api_"
        const val KEY_BYTES = 32
        const val VISIBLE = 12
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/localapi/ApiKeyController.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/**
 * The API key, as the desktop shell's Settings ▸ API key… window manages it. Only the shell's own
 * token reaches these (LocalApiSecurity), never the UI's that the renderer's calls carry, so the key
 * is shown in the shell's own window alone, once.
 */
@RestController
@RequestMapping("/api/auth/api-key")
class ApiKeyController(private val keys: ApiKeys) {
    @GetMapping
    fun status(): ApiKeyStatus = keys.status()

    @PostMapping
    fun generate(): NewApiKey = keys.generate()
}
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/localapi/LocalApiSecurityTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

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
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/localapi/LocalCaller.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import org.springframework.http.HttpHeaders
import org.springframework.test.web.servlet.request.RequestPostProcessor

/** The UI's token in every test context, from test-local-api.properties, which only the test classpath has. */
const val TEST_UI_TOKEN = "test-ui-token"

/** The shell's own token in every test context, which alone manages the API key. */
const val TEST_SHELL_TOKEN = "test-shell-token"

/** The loopback port a test's requests arrive on, as the backend's socket would take them. */
const val TEST_PORT = 47123

/**
 * A MockMvc request as the local API's guards accept it (skrymer-ai ADR 0034): arriving on the
 * loopback port, for 127.0.0.1 on it, with [token] as its bearer credential, the UI's unless told
 * otherwise, and none when [token] is null. Every endpoint's test sends its requests through this:
 * `mvc.get().uri("/api/orders").with(localCaller())`. A test answered 421 or 401 is missing it;
 * never loosen the guards, `permitAll` a path or mock the filter away to make a test pass.
 */
fun localCaller(token: String? = TEST_UI_TOKEN, host: String = "127.0.0.1:$TEST_PORT") =
    RequestPostProcessor { request ->
        request.localPort = TEST_PORT
        request.addHeader(HttpHeaders.HOST, host)
        if (token != null) request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer $token")
        request
    }
SCAFFOLD_EOF
mkdir -p backend/src/test/resources
cat > backend/src/test/resources/test-local-api.properties <<'SCAFFOLD_EOF'
# The local API's tokens in every test context, which only the test classpath has: application.properties
# imports it, and LocalCaller.kt's localCaller() sends them (skrymer-ai ADR 0034).
app.local-api.ui-token=test-ui-token
app.local-api.shell-token=test-shell-token
SCAFFOLD_EOF
cat > backend/src/main/resources/db/migration/V1__api_key.sql <<'SCAFFOLD_EOF'
-- The API key scripts and other external callers use (skrymer-ai ADR 0034). There is at most one:
-- regenerating it replaces the row. Only the key's SHA-256 is kept, and its first characters, which
-- name it in the app's settings; the key itself is shown once, when it is generated, and never stored.
CREATE TABLE api_key (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    prefix     TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    created_at TEXT NOT NULL
);
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/orders/domain/Order.kt <<'SCAFFOLD_EOF'
package com.initech.desk.orders.domain

import java.time.Instant

/** An order the warehouse ships. */
data class Order(val id: Long, val customer: String, val placedAt: Instant)
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/orders/service/Orders.kt <<'SCAFFOLD_EOF'
package com.initech.desk.orders.service

import com.initech.desk.orders.domain.Order
import org.springframework.stereotype.Service

/** The warehouse's orders. */
@Service
class Orders(private val store: OrderStore) {
    fun all(): List<Order> = store.all()

    fun count(): Long = store.count()
}

/** Where orders are kept: the persistence layer implements it on jOOQ. */
interface OrderStore {
    fun all(): List<Order>

    fun count(): Long
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/orders/api/OrderController.kt <<'SCAFFOLD_EOF'
package com.initech.desk.orders.api

import com.initech.desk.orders.domain.Order
import com.initech.desk.orders.service.Orders
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** The orders, as the SPA lists them. */
@RestController
@RequestMapping("/api/orders")
class OrderController(private val orders: Orders) {
    @GetMapping
    fun all(): List<Order> = orders.all()
}
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/orders/api/OrderControllerTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.orders.api

import com.initech.desk.orders.domain.Order
import com.initech.desk.orders.service.OrderStore
import java.time.Instant
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.mockito.BDDMockito.given
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.test.context.bean.override.mockito.MockitoBean
import org.springframework.test.web.servlet.assertj.MockMvcTester

/** The orders list, as the SPA asks for it. */
@SpringBootTest
@AutoConfigureMockMvc
class OrderControllerTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @MockitoBean
    lateinit var store: OrderStore

    @Test
    fun `lists every order`() {
        // Given two orders
        given(store.all()).willReturn(
            listOf(Order(1, "Initrode", Instant.parse("2026-12-01T10:00:00Z")), Order(2, "Chotchkie's", Instant.parse("2026-12-02T10:00:00Z"))),
        )

        // When the SPA lists them
        val result = mvc.get().uri("/api/orders").exchange()

        // Then both are answered
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().extractingPath("$.length()").isEqualTo(2)
    }
}
SCAFFOLD_EOF
cat > backend/src/main/resources/application.properties <<'SCAFFOLD_EOF'
spring.application.name=initech
spring.datasource.url=jdbc:sqlite:${app.data-dir:./data}/app.db
# Only the test classpath has this file, which gives the tests the local API's tokens.
spring.config.import=optional:classpath:test-local-api.properties
# The local API (skrymer-ai ADR 0034). The desktop shell passes its per-launch tokens in environment
# variables, APP_LOCALAPI_UITOKEN for the renderer's calls and APP_LOCALAPI_SHELLTOKEN for its own,
# which ps doesn't show and which outrank every properties file, the dev profile's too. No file here
# names a token: without the shell's, only the API key is accepted.
# The only origins a request may name: the app's own page, whose /api calls the shell forwards.
app.local-api.allowed-origins=app://app
# Health answers UP or DOWN and nothing more, to the shell and to callers with the key alike.
management.endpoint.health.show-details=never
management.endpoint.health.show-components=never
server.address=127.0.0.1
server.port=47321
management.endpoints.web.base-path=/api/actuator
SCAFFOLD_EOF
cat > backend/src/main/resources/config/application-dev.properties <<'SCAFFOLD_EOF'
# The local API under the dev profile, which `just up` runs the backend with (skrymer-ai ADR 0034).
# The tokens are fixed and no secret: the dev server's proxy adds the UI's to every /api call, and
# the desktop shell sends its own in attach mode, which the proxy never carries, so the renderer
# can't manage the API key in dev either. bootJar leaves this file out, so a packaged app never has
# it, and its shell's random tokens, in the environment, would outrank it anyway.
app.local-api.ui-token=dev-ui-token-not-a-secret
app.local-api.shell-token=dev-shell-token-not-a-secret
# The renderer is served by the dev server, whose proxy passes its origin on.
app.local-api.allowed-origins=app://app,http://localhost:5173
SCAFFOLD_EOF
cat > desktop/README.md <<'SCAFFOLD_EOF'
# The desktop shell

Electron around the React SPA in `../frontend`, with the Spring Boot backend in `../backend` as its child process (skrymer-ai ADR 0031).

## Running it

- `just up` runs the SPA's Vite dev server, the backend under bootRun, and this shell attached to both.
- `just desktop-built` builds and packages every part, then runs the packaged app as it ships: the shell spawns the backend on the bundled runtime and stops it on quit.
- `pnpm test` runs the unit tests; `pnpm test:e2e` packages the app and drives it with Playwright, under `xvfb-run` on a Linux machine with no display.
- `DESKTOP_E2E_EXECUTABLE=<executable> pnpm test:e2e` drives another packaged app, such as an installed one, as it is: nothing is built, a link to the executable is followed to find its resources, and no test changes the app's files, so a read-only install works. The crash test runs on a copy of the backend in its own temporary folder.
- `pnpm package` packages the app into `dist/linux-unpacked`, then builds the AppImage and the deb from it in `dist/` (see below). `--dir` stops at the packed app; `--prepackaged` builds the installers alone, from the app `pnpm test:e2e` packed.
- `pnpm smoke` drives the end-to-end tests against the AppImage, extracted, and the deb: installed on CI, where sudo asks no password, else extracted. Its arguments go to Playwright, such as `--grep`.
- After `pnpm package --dir`, `pnpm startup` times the backend's start with the AOT cache, demanded with `-XX:AOTMode=on` so a rejected cache fails, and without.
- The app is packaged for Linux only. Elsewhere, such as on a developer's Mac, `just desktop-built` and `pnpm test:e2e` run the unpackaged built app, spawning the backend's jar on the JDK in `JAVA_HOME` or on the PATH, and say so; the tests of the bundled runtime are skipped there, and `pnpm startup` refuses.

## The packaged app

The packaged app needs no Java on the machine (skrymer-ai ADR 0032). `pnpm package` builds the SPA, the boot jar and the shell, then `scripts/bundle.ts` stages `bundle/`, and electron-builder (`electron-builder.yml`) copies it into the app's resources:

| In `resources/` | What it is                                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime/`      | A Java 25 runtime, jlinked from Temurin to the modules jdeps finds the backend needs, plus a floor of modules it misses (`FLOOR` in `scripts/runtime.ts`). |
| `backend/`      | The boot jar extracted: `app.jar`, its libraries in `lib/`, and `app.aot`, the JVM AOT cache.                                                              |
| `frontend/`     | The built SPA, which app:// serves.                                                                                                                        |

electron-builder's `afterPack` hook, `scripts/after-pack.ts`, trains `app.aot` inside the packed app, on the bundled runtime, then starts the app on it with `-XX:AOTMode=on`, failing the build if the cache can't be used. The packaged shell runs `resources/runtime/bin/java -XX:AOTCache=resources/backend/app.aot -jar resources/backend/app.jar`, never `JAVA_HOME` or the PATH, and starts without the cache, only slower, if it is missing. A missing runtime or jar shows the failure window, saying to reinstall; a runtime that is there but can't be run says to reinstall or check it is executable, and a missing jar `DESKTOP_BACKEND_JAR` named names the variable.

The runtime is linked from JDK 25 only: JDK 26's jlinked runtime can't load its own AOT cache. A library that needs a JDK module only by reflection fails at runtime with a `ClassNotFoundException` or `NoClassDefFoundError` for a `java.*` or `jdk.*` class; add that module to `FLOOR`, saying why. The floor already holds the modules found only through a service, which jdeps never names: `jdk.localedata`, for dates and numbers in the user's language, and `jdk.charsets`.

## The installers

`pnpm package` builds two, named for the version in `package.json`:

- **The AppImage**, `dist/<productName>-<version>.AppImage`, runs on any Linux once it is executable: `chmod +x shop-0.1.0.AppImage && ./shop-0.1.0.AppImage`. Its runtime is the static one (`toolsets` in `electron-builder.yml`), so libfuse2 isn't needed, only FUSE itself. Where AppArmor restricts unprivileged user namespaces (Ubuntu 24.04), the AppImage's launcher finds Chromium's sandbox can't start and runs the app with `--no-sandbox`: it runs, unsandboxed. Install the deb to keep the sandbox there.
- **The deb**, `dist/<name>_<version>_amd64.deb`, for Debian and Ubuntu: `sudo apt install ./shop-desktop_0.1.0_amd64.deb`. It installs the app in `/opt/<productName>/`, links it onto the PATH, and, where AppArmor is there, an AppArmor profile that lets its sandbox start. `sudo apt remove shop-desktop` uninstalls it. Its description, author and homepage come from `package.json`: set the author's email if the wizard left `set-your-email@example.com`.

The AOT cache is trained in `dist/linux-unpacked` and holds the jars' modification times, which the JVM checks before using it. The installers are built from that folder, the AppImage's files hard-linked into its stage so they keep their times (`scripts/installers.ts`); `pnpm smoke` proves each still starts with the cache.

## Cutting a release

The `skrymer-ai release` workflow (`.github/workflows/skrymer-ai.release.yml`, which setup writes) builds both installers on a `v` tag and attaches them to a GitHub release:

1. Bump `version` in `package.json` (say to `0.2.0`), commit and push.
2. Tag that commit `v0.2.0`, and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.

The workflow fails if the tag isn't the version with a `v` before it. In a repo holding more than this project, setup writes it as `skrymer-ai-<folder>.release.yml`, and the tag carries the folder's slug and a slash first: `apps__desktop/v0.2.0` for a project in `apps/desktop`. Run it by hand (Actions, `skrymer-ai release`, Run workflow) to build the installers as artifacts without releasing them. The installers aren't signed and the app doesn't update itself yet.

## How the shell finds the backend

The renderer calls the backend at the relative `/api`. In dev, Vite's proxy forwards it; in the built app, the shell serves the SPA from `app://app` and forwards `/api/*` to `http://127.0.0.1:<port>/api/*`. The port is in `src/main/port.ts`, and the backend binds `127.0.0.1` only.

The environment overrides each setting:

| Variable               | Default                                                                             | What it sets                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DESKTOP_BACKEND`      | `spawn`                                                                             | `attach` connects to a backend already running (what `pnpm dev` sets); `spawn` starts `java -jar` and stops it on quit. A built app always spawns. |
| `DESKTOP_DEV_URL`      | `http://localhost:5173`                                                             | The SPA's dev server, in attach mode.                                                                                                              |
| `DESKTOP_BACKEND_PORT` | `src/main/port.ts`                                                                  | The backend's port on 127.0.0.1.                                                                                                                   |
| `DESKTOP_DATA_DIR`     | `<userData>/data`                                                                   | The folder of the backend's SQLite file.                                                                                                           |
| `DESKTOP_BACKEND_JAR`  | `../backend/build/libs` (its boot jar), or `resources/backend/app.jar` packaged     | The jar spawn mode runs. A packaged app runs another jar without the AOT cache, which was trained on its own.                                      |
| `DESKTOP_FRONTEND_DIR` | `../frontend/dist`, or `resources/frontend` packaged                                | The built SPA app:// serves.                                                                                                                       |
| `JAVA_HOME`            | `java` on the PATH                                                                  | The JDK spawn mode runs the jar on, unpackaged. A packaged app ignores it, and runs `resources/runtime/bin/java`.                                  |
| `DESKTOP_LOG_DIR`      | Electron's logs folder: `~/Library/Logs/<app>` on macOS, `<userData>/logs` on Linux | Where `backend.log` and `desktop.log` go.                                                                                                          |

## Who may call the API

Binding to `127.0.0.1` keeps the network out, but not the browser's pages or the other programs on this computer, so the backend checks every request itself (`backend/src/main/kotlin/<package>/localapi/`, skrymer-ai ADR 0034):

- **Host.** A request must be for `127.0.0.1:<port>` or `localhost:<port>`; any other is answered `421 Misdirected Request`. A web page that rebinds its own DNS name to `127.0.0.1` still sends its own name, so this is what stops DNS rebinding.
- **Origin.** A request naming an origin must come from `app://app` (or, under the dev profile, the Vite dev server); any other, a preflight included, is answered `403`. Scripts send no origin. There is no CORS configuration: no page of another origin may call the API.
- **A credential.** Every `/api` path, health included, needs `Authorization: Bearer <credential>`: the UI token or the API key, else `401`. A new endpoint is protected without a line of configuration.

The **UI token** is the shell's. It makes a new 256-bit token each time it spawns the backend and passes it in the backend's environment (`APP_UI_TOKEN`), never on the command line, where `ps` shows it. The shell adds it to each `/api` call it forwards; the renderer never sees it, and the shell never forwards a call to the API key's endpoints (`/api/auth/**`), which only the UI token reaches.

In dev the token is fixed and no secret, `dev-ui-token-not-a-secret`: the SPA's Vite proxy adds it, the shell sends it in attach mode, and only the backend's dev profile (`backend/src/main/resources/config/application-dev.properties`) accepts it, so `just up` works as before. A packaged backend never runs the dev profile. Attached to a backend on another port, or a Vite server on another origin, change the profile, the proxy and `DESKTOP_DEV_URL` together.

The **API key** is for scripts and other programs. There's none until you make one, so the API is closed to them by default: choose **Settings ▸ API key…**, then **Generate**. The key is shown once, there; **Copy** puts it on the clipboard. The backend keeps only its SHA-256 and its first 12 characters, which the window shows afterwards to name it. **Regenerate** replaces it, and the old key stops working at once. A script calls the API with it:

```sh
curl -H "Authorization: Bearer $API_KEY" http://127.0.0.1:<port>/api/actuator/health
```

or, from Node:

```js
const response = await fetch("http://127.0.0.1:<port>/api/actuator/health", {
  headers: { Authorization: `Bearer ${process.env.API_KEY}` },
})
console.log(response.status, await response.json())
```

Never `permitAll` a path, add a CORS configuration, or widen the hosts and origins the backend accepts: a new client brings the key.

## When something goes wrong

A splash shows until the backend is healthy. If it can't start (its port is taken, Java or its jar is missing, it exits, or it isn't healthy within two minutes) or it stops later, the shell shows its failure window: the reason, what to do about it, the backend's last log lines, the full log's path, and Restart and Quit. Restart starts the backend again behind the splash; nothing restarts on its own.

The backend's output goes to `backend.log`, and the shell's own events to `desktop.log`, both in the log folder above. Each file is moved aside once it reaches 5 MB, as `.1` and `.2`, so three of each are kept. Writes are held for at most 250 ms and flushed when the shell quits or crashes. In attach mode the backend's output stays in the `just up` terminal, and the failure window says so.

The failure page runs no script. Its preload wires the two buttons to two IPC messages, and the main process acts on one only when it comes from the failure window, at its own `app://failure` origin. The API key window is built the same way, at `app://api-key`.

## The sandbox

Every window is sandboxed, context-isolated, without Node, under a Content Security Policy of its own origin only. On a Linux machine where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 on) and Electron's `chrome-sandbox` isn't setuid root, Chromium's sandbox can't start, so the scripts pass `--no-sandbox` there, never on CI, whose job lifts the restriction instead.
SCAFFOLD_EOF
cat > frontend/vite.config.ts <<'SCAFFOLD_EOF'
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api/": {
        target: "http://127.0.0.1:47321",
        changeOrigin: true,
        headers: { Authorization: "Bearer dev-ui-token-not-a-secret" },
      },
    },
  },
})
SCAFFOLD_EOF
cat > CLAUDE.md <<'SCAFFOLD_EOF'
# Initech

A desktop app: the React SPA in frontend/, the Spring Boot backend in backend/, and the Electron shell in desktop/.
SCAFFOLD_EOF
