#!/usr/bin/env bash
# Initech's desktop app, as the desktop pack scaffolds it with MCP answered yes: the Spring Boot
# backend in backend/ with its local API guards (the Host and Origin checks, the UI and shell tokens
# and the API key) and its MCP server at /mcp with its transport, as kotlin-spring writes them for a
# desktop stack, the MCP client test helper and the guards' and sessions' tests, the starter's
# greeting example (a REST endpoint and an MCP tool over one service, each tested), an orders module
# the team added beside it with a service and a controller, the build, the shell's README and port,
# and the SPA's Vite config. Nothing is installed.
set -euo pipefail
mkdir -p desktop/src/main frontend backend/src/main/resources/config backend/src/main/resources/db/migration \
  backend/src/test/kotlin/com/initech/desk/localapi \
  backend/src/main/kotlin/com/initech/desk/greeting/domain backend/src/main/kotlin/com/initech/desk/greeting/service backend/src/main/kotlin/com/initech/desk/greeting/api \
  backend/src/test/kotlin/com/initech/desk/greeting/domain backend/src/test/kotlin/com/initech/desk/greeting/api \
  backend/src/main/kotlin/com/initech/desk/localapi backend/src/main/kotlin/com/initech/desk/orders/domain backend/src/main/kotlin/com/initech/desk/orders/service backend/src/main/kotlin/com/initech/desk/orders/api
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
import org.springframework.ai.mcp.server.common.autoconfigure.properties.McpServerStreamableHttpProperties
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
 * 3. Every path needs one of them, health included, and the API key's own endpoints
 *    and backup and restore
 *    need the shell's: the UI's token, which the shell and the dev server's proxy add to the
 *    renderer's calls, never reaches them, nor does the API key.
 *    MCP (skrymer-ai ADR 0036) needs the API key alone, wherever Spring AI's endpoint property puts
 *    it: agents are external callers, and neither the shell nor the renderer calls it.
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
        mcp: McpServerStreamableHttpProperties,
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
                authorize("/api/backup/**", hasAuthority(Caller.SHELL.name))
                // MCP's endpoint, wherever its property puts it; the pattern matches the path itself too.
                authorize("${mcp.mcpEndpoint}/**", hasAuthority(Caller.API_KEY.name))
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

import com.initech.desk.backup.DataRestored
import com.initech.desk.jooq.tables.references.API_KEY
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.Base64
import java.util.HexFormat
import org.jooq.DSLContext
import org.springframework.context.ApplicationEventPublisher
import org.springframework.context.event.EventListener
import org.springframework.stereotype.Service

/** Whether an API key exists, and if so its visible [prefix] and when it was made. */
data class ApiKeyStatus(val exists: Boolean, val prefix: String?, val createdAt: Instant?)

/** A key just generated: the only time [key] itself is ever seen. */
data class NewApiKey(val key: String, val prefix: String, val createdAt: Instant)

/**
 * Published once a new API key has replaced the one before it, in the database and in memory, so
 * the old key is refused from then on. Anything a caller opened with the old key and keeps open,
 * such as an agent's MCP session and its stream (skrymer-ai ADR 0036), listens for it and closes.
 */
data object ApiKeyRegenerated

/**
 * The one API key external callers use (skrymer-ai ADR 0034). There's none until the user generates
 * one, so external access is off by default. A key is 256 random bits; only its SHA-256 and its
 * first characters are stored, and regenerating it replaces both, so the old key stops working at
 * once. A fast hash is enough for a key this random: no dictionary or brute force reaches it.
 *
 * The current hash is read from the database once, at the first check, and kept in memory, which
 * [generate] replaces as it writes the row, so a request costs no query.
 * A restore, which may bring back another key, clears it ([DataRestored]).
 * Each hash takes a MessageDigest of its own, since one instance isn't safe to share between
 * threads. Each new key is announced ([ApiKeyRegenerated]).
 */
@Service
class ApiKeys(private val dsl: DSLContext, private val events: ApplicationEventPublisher) {
    private val random = SecureRandom()

    /** The current key's hash, null until first read; a [Current] with no hash when there's no key. */
    @Volatile
    private var current: Current? = null

    fun status(): ApiKeyStatus {
        val row = dsl.selectFrom(API_KEY).fetchOne() ?: return ApiKeyStatus(false, null, null)
        return ApiKeyStatus(true, row.prefix, Instant.parse(row.createdAt))
    }

    /** A new key, replacing any before it, in the database and in memory alike, then announced. */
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
        events.publishEvent(ApiKeyRegenerated)
        return NewApiKey(key, prefix, created)
    }

    /** Whether [presented] is the current key, compared by hash in constant time. */
    fun matches(presented: String) = matches(presented.toByteArray())

    /** Whether the bytes [presented] are the current key's, compared by hash in constant time. */
    fun matches(presented: ByteArray): Boolean {
        val stored = (current ?: load()).sha256 ?: return false
        return MessageDigest.isEqual(sha256(presented), stored)
    }

    /** Forgets the hash in memory once a restore has replaced the data, so the next check reads the restored key's. */
    @EventListener(DataRestored::class)
    fun forget() = synchronized(this) { current = null }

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
mkdir -p backend/src/main/kotlin/com/initech/desk/backup
cat > backend/src/main/kotlin/com/initech/desk/backup/Backups.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path

/** A restore refused for [message], a sentence the shell shows the user; the live data is untouched. */
class RestoreRefused(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** A restore something else holding the database stopped; the live data is untouched. */
class RestoreBlocked(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** A restore whose body is over the size limit; the live data is untouched. */
class RestoreTooLarge(message: String) : RuntimeException(message)

/** A restore the disk has too little room for; the live data is untouched. */
class RestoreNoRoom(message: String) : RuntimeException(message)

/**
 * What a backup of this app's database is, which the shell asks before its dialogs, so it holds
 * nothing of either database: the file's [extension], its [mediaType], and [safetyCopies], where a
 * restore keeps the data it replaces, worded to follow "the data as it is now is saved first, ".
 */
data class BackupFormat(val extension: String, val mediaType: String, val safetyCopies: String)

/**
 * Backs up and restores the app's data while it runs, behind the shell's File ▸ Back up… and File ▸
 * Restore… (skrymer-ai ADR 0035, ADR 0039): one implementation per database the app can run on,
 * SQLite's online backup API or PostgreSQL's pg_dump and pg_restore, the wizard writing the one its
 * database needs. A backup has every table, a new one included, with no code here.
 */
interface Backups {
    /** The largest file a restore takes, in bytes, which the shell checks a file against before uploading it. */
    val maxRestoreSize: Long

    val format: BackupFormat

    /** A new file in the staging folder named for [what], for a backup or an upload on its way. */
    fun stagingFile(what: String): Path

    /** Backs the live data up to [target] while the app keeps serving. */
    fun backUpTo(target: Path)

    /**
     * Replaces the live data with the backup in [body], of [declaredLength] bytes or -1 when unknown,
     * once it has passed every check; answers where the data it replaced is kept, as the shell shows it.
     */
    fun restore(body: InputStream, declaredLength: Long): String
}

private const val BUFFER = 64 * 1024
private const val KIB = 1024L

/**
 * Writes [body] to [staged], refusing it before it is read when [declaredLength] is over [limit]
 * bytes, and as it is read once it passes them.
 */
internal fun stageUpload(body: InputStream, declaredLength: Long, staged: Path, limit: Long) {
    if (declaredLength > limit) throw tooLarge(limit)
    Files.newOutputStream(staged).use { out ->
        val buffer = ByteArray(BUFFER)
        var total = 0L
        var read = body.read(buffer)
        while (read >= 0) {
            total += read
            if (total > limit) throw tooLarge(limit)
            out.write(buffer, 0, read)
            read = body.read(buffer)
        }
    }
}

internal fun tooLarge(limit: Long) = RestoreTooLarge("The file is over the ${readable(limit)} limit.")

/** [bytes] in the largest of GB, MB and KB that divides them, else in bytes. */
internal fun readable(bytes: Long): String =
    listOf("GB" to KIB * KIB * KIB, "MB" to KIB * KIB, "KB" to KIB)
        .firstOrNull { (_, unit) -> bytes % unit == 0L }
        ?.let { (name, unit) -> "${bytes / unit}$name" }
        ?: "${bytes}B"
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/SqliteBackups.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.UUID
import javax.sql.DataSource
import kotlin.io.path.deleteIfExists
import kotlin.io.path.listDirectoryEntries
import kotlin.random.Random
import org.flywaydb.core.Flyway
import org.slf4j.LoggerFactory
import org.sqlite.SQLiteConnection
import org.sqlite.core.Codes
import org.sqlite.core.DB
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.boot.jdbc.autoconfigure.DataSourceProperties
import org.springframework.context.ApplicationEventPublisher
import org.springframework.stereotype.Service

/**
 * Backs up and restores the app's SQLite file while the app runs (skrymer-ai ADR 0035), through
 * SQLite's online backup API as sqlite-jdbc exposes it (`DB.backup` and `DB.restore`), copying every
 * page in one step (https://www.sqlite.org/c3ref/backup_finish.html). Every table is in it, a new
 * one included, with no code here. Never copy the file itself while the app runs: the copy can
 * catch it mid-write, and misses what the write-ahead log still holds.
 *
 * A backup reads the live file on a connection of its own, beside the pool's one, so the app keeps
 * serving: under the write-ahead log a reader never blocks the writer. Backups and uploads are staged
 * in the staging folder, the temporary folder unless set, which so needs room for one copy of the
 * data; the staged file is deleted once sent or restored.
 *
 * A restore opens the upload as an untrusted file ([UntrustedSqlite]), checks it is a whole SQLite
 * file with the live one's page size, refuses one from a newer version of the app, migrates an older
 * one, refusing it when a migration fails on its data, and refuses one with a trigger or view this
 * app's schema doesn't have. It then saves the live data in `backups/` beside the database, deleted
 * again when the restore fails, and copies the upload over the live file in one write transaction,
 * on the pool's one connection, held with no transaction open, so other requests wait rather than see
 * half of it. Anything that keeps the database's data in memory listens for [DataRestored],
 * published once that connection is back in the pool; once the data is replaced, a listener's
 * failure, or the pruning's to the last [KEEP] safety copies, is logged and the restore still
 * answers its safety copy.
 */
@Service
@EnableConfigurationProperties(BackupProperties::class)
class SqliteBackups(
    private val dataSource: DataSource,
    private val dataSourceProperties: DataSourceProperties,
    private val flyway: Flyway,
    private val properties: BackupProperties,
    private val events: ApplicationEventPublisher,
) : Backups {
    private val dataDir: Path = databaseFile(dataSourceProperties.determineUrl()).parent

    override val maxRestoreSize: Long get() = properties.maxRestoreSize.toBytes()

    /** A SQLite file, of the registered type (https://www.iana.org/assignments/media-types/application/vnd.sqlite3). */
    override val format = BackupFormat("db", "application/vnd.sqlite3", "in ${dataDir.resolve(BACKUPS)}")

    override fun stagingFile(what: String): Path =
        Files.createDirectories(properties.stagingDir).resolve("$what-${UUID.randomUUID()}.db")

    /** Copies the live database to [target], on a connection of its own, while the app keeps serving. */
    override fun backUpTo(target: Path) {
        DriverManager.getConnection(dataSourceProperties.determineUrl()).use { connection ->
            val code = connection.sqlite().backup(MAIN, target.toString(), null, SLEEP_MS, busyTries, ALL_PAGES)
            requireOk(code, "back up the data")
        }
    }

    /** Replaces the live data with the SQLite file in [body] once it passes every check; answers its safety copy. */
    override fun restore(body: InputStream, declaredLength: Long): String {
        val staged = stagingFile("restore")
        try {
            stageUpload(body, declaredLength, staged, maxRestoreSize)
            UploadChecks(dataSource, flyway).check(staged)
            val copy = dataSource.connection.use { connection -> replace(connection, staged) }
            // Once the pool's one connection is back, so a listener that reloads from the database gets it.
            runCatching { events.publishEvent(DataRestored) }
                .onFailure { log.error("The data was restored, but a listener of DataRestored failed", it) }
            pruneSafetyCopies()
            return copy.toString()
        } finally {
            SIDECARS.forEach { Path.of("$staged$it").deleteIfExists() }
        }
    }

    /**
     * Saves the [live] data as a safety copy, then copies [staged] over it; deletes the copy when the
     * restore fails, so failed restores don't pile copies up.
     *
     * sqlite-jdbc's `restore` answers the error code of its connection to the staged file, never the
     * live one's (`Java_org_sqlite_core_NativeDB_restore` in NativeDB.c), and SQLite's backup API
     * leaves SQLITE_BUSY out of what `sqlite3_backup_finish` answers
     * (https://www.sqlite.org/c3ref/backup_finish.html), so a restore that another program's lock
     * stopped answers SQLITE_OK. A marker in the staged file's `user_version`, read back from the
     * live database, tells; the staged file's own value is then put back, a failure to do so logged, since
     * the data is replaced by then and its safety copy kept.
     */
    private fun replace(live: Connection, staged: Path): Path {
        val original = UntrustedSqlite(staged).connection.use { it.single("PRAGMA user_version").toInt() }
        val marker = generateSequence { Random.nextInt() }.first { it != original && it != userVersion(live) }
        UntrustedSqlite(staged).connection.use { it.run("PRAGMA user_version=$marker") }
        val copy = safetyCopy(live.sqlite())
        var restored = false
        try {
            val code = live.sqlite().restore(MAIN, staged.toString(), null, SLEEP_MS, busyTries, ALL_PAGES)
            requireOk(code, "restore the backup")
            if (userVersion(live) != marker) {
                throw RestoreBlocked("Another program held the database's lock, so nothing was restored. Try again.")
            }
            restored = true
        } finally {
            if (!restored) copy.deleteIfExists()
        }
        runCatching { live.run("PRAGMA user_version=$original") }
            .onFailure { log.error("The data was restored, but its user_version is still the marker {}", marker, it) }
        return copy
    }

    /** Saves the [live] data as backups/before-restore-<time>.db. */
    private fun safetyCopy(live: DB): Path {
        val folder = Files.createDirectories(dataDir.resolve(BACKUPS))
        val copy = folder.resolve("$SAFETY_PREFIX${STAMP.format(Instant.now())}.db")
        requireOk(live.backup(MAIN, copy.toString(), null, SLEEP_MS, busyTries, ALL_PAGES), "save the live data")
        return copy
    }

    /**
     * Keeps the last [KEEP] safety copies, once a restore went through, so a failed one pushes none
     * out; one that can't be deleted is logged and left, and deleted on a later restore.
     */
    private fun pruneSafetyCopies() =
        runCatching { dataDir.resolve(BACKUPS).listDirectoryEntries("$SAFETY_PREFIX*.db") }
            .getOrDefault(emptyList())
            .sortedDescending()
            .drop(KEEP)
            .forEach { old ->
                runCatching { Files.delete(old) }
                    .onFailure { log.warn("Couldn't delete the old safety copy {}", old, it) }
            }

    private val busyTries get() = properties.busyRetries

    private companion object {
        val log = LoggerFactory.getLogger(SqliteBackups::class.java)
        const val MAIN = "main"
        const val BACKUPS = "backups"
        const val SAFETY_PREFIX = "before-restore-"
        const val KEEP = 3

        /** Every page in one sqlite3_backup_step: a negative count copies all that remain. */
        const val ALL_PAGES = -1

        /** How long to wait between tries when the source or destination is locked (SQLITE_BUSY). */
        const val SLEEP_MS = 100

        val SIDECARS = listOf("", "-wal", "-shm", "-journal")
        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("uuuuMMdd-HHmmss-SSSSSS").withZone(ZoneOffset.UTC)
    }
}

/** Fails naming [what] when a backup-API call answered [code] rather than SQLITE_OK. */
private fun requireOk(code: Int, what: String) =
    check(code == Codes.SQLITE_OK) { "Couldn't $what: SQLite answered $code." }

/** The sqlite-jdbc database behind a connection, the pool's proxy included, whose backup API it calls. */
private fun Connection.sqlite(): DB = unwrap(SQLiteConnection::class.java).database

/** The database's `PRAGMA user_version`. */
private fun userVersion(connection: Connection): Int = connection.single("PRAGMA user_version").toInt()
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/StagedMigration.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import javax.sql.DataSource
import org.flywaydb.core.Flyway
import org.flywaydb.core.api.FlywayException
import org.flywaydb.core.api.MigrationState
import org.flywaydb.core.api.pattern.ValidatePattern

/**
 * Brings a staged backup, on [staged], to this app's schema with the app's own Flyway, [own]
 * (skrymer-ai ADR 0035): refuses it unless Flyway knows its history as this app's, at this app's
 * version or an older one, then migrates it, refusing it when Flyway fails on it, a migration on its
 * data among them. Each refusal is a sentence the shell shows the user.
 */
internal fun migrateStaged(own: Flyway, staged: DataSource) {
    val flyway = Flyway.configure(own.configuration.classLoader)
        .configuration(own.configuration)
        .dataSource(staged)
        .ignoreMigrationPatterns(*own.configuration.ignoreMigrationPatterns, ValidatePattern.fromPattern(PENDING))
        .load()
    try {
        val info = flyway.info()
        if (info.applied().isEmpty()) refuse("The file has no schema history: it isn't a backup of this app.")
        if (info.all().any { it.state in FUTURE }) {
            refuse(
                "The backup is from a newer version of the app, at schema version ${info.current()?.version}. " +
                    "Update the app, then restore it.",
            )
        }
        val validation = flyway.validateWithResult()
        if (!validation.validationSuccessful) {
            refuse("The backup's schema history doesn't match this app's: ${validation.allErrorMessages}")
        }
        flyway.migrate()
    } catch (error: FlywayException) {
        refuse("The backup couldn't be brought up to this app's schema: ${error.message}", error)
    }
}

/** Refuses the restore, saying [message]. */
internal fun refuse(message: String, cause: Throwable? = null): Nothing = throw RestoreRefused(message, cause)

private const val PENDING = "*:pending"
private val FUTURE = setOf(MigrationState.FUTURE_SUCCESS, MigrationState.FUTURE_FAILED)
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/DatabaseFile.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import java.net.URLDecoder
import java.nio.file.Path

private const val JDBC_SQLITE = "jdbc:sqlite:"

/**
 * The file a SQLite JDBC [url] names, as a plain path or a `file:` URI, its query left out
 * (https://www.sqlite.org/uri.html): backup and restore copy that file and keep its safety copies
 * beside it (skrymer-ai ADR 0035). A database in memory, or another database's URL, has no such
 * file, so the app fails at startup saying so.
 */
fun databaseFile(url: String): Path {
    val name = url.takeIf { it.startsWith(JDBC_SQLITE) }?.removePrefix(JDBC_SQLITE)
    check(name != null && !inMemory(name)) { "Backup and restore needs the database in a SQLite file, not $url." }
    val path = name.substringBefore('?').let { if (it.startsWith("file:")) fileUriPath(it) else it }
    return Path.of(path).toAbsolutePath()
}

/** Whether [name] opens a database in memory, by SQLite's special name or a URI's `mode=memory`. */
private fun inMemory(name: String): Boolean =
    name.isEmpty() || name.startsWith(":memory:") || name.startsWith("file::memory:") ||
        Regex("[?&]mode=memory(&|$)").containsMatchIn(name)

/**
 * The path of a `file:` URI, `file:/abs`, `file:///abs`, `file://localhost/abs` or `file:relative`,
 * its %-escapes decoded; SQLite takes no authority other than an empty one or localhost.
 */
private fun fileUriPath(uri: String): String {
    val rest = uri.removePrefix("file:")
    val path = if (rest.startsWith("//")) "/" + rest.removePrefix("//").substringAfter('/', "") else rest
    return URLDecoder.decode(path.replace("+", "%2B"), Charsets.UTF_8)
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/UntrustedSqlite.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import java.nio.file.Path
import org.sqlite.SQLiteConnection
import org.sqlite.SQLiteDataSource

/**
 * Connections to a SQLite file from outside the app, an upload to restore, each opened as SQLite's
 * security page advises for a database file from an untrusted source
 * (https://www.sqlite.org/security.html, "Untrusted SQLite Database Files"): `trusted_schema` off,
 * so the file's triggers, views and schema expressions run no SQL function or virtual table that
 * hasn't been security audited (https://www.sqlite.org/pragma.html#pragma_trusted_schema), and
 * `cell_size_check` on, so a damaged page is caught as it is read. sqlite-jdbc's settings name
 * neither, so each connection runs both pragmas before anything else.
 */
class UntrustedSqlite(file: Path) : SQLiteDataSource() {
    init {
        url = "jdbc:sqlite:$file"
    }

    override fun getConnection(username: String?, password: String?): SQLiteConnection =
        super.getConnection(username, password).also { connection ->
            connection.createStatement().use { statement ->
                statement.execute("PRAGMA trusted_schema=OFF")
                statement.execute("PRAGMA cell_size_check=ON")
            }
        }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/UploadChecks.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.SQLException
import javax.sql.DataSource
import org.flywaydb.core.Flyway

/**
 * The checks an upload passes before it replaces the live data (skrymer-ai ADR 0035), each on
 * connections that don't trust its schema ([UntrustedSqlite]): it is a whole SQLite file with the
 * live database's page size; Flyway knows its history as this app's, at this app's version or an
 * older one, and migrates it; and, migrated, it has no trigger or view the live database doesn't.
 * Each failure refuses the restore with a sentence the shell shows the user.
 */
class UploadChecks(private val dataSource: DataSource, private val flyway: Flyway) {
    /** Checks [staged] and migrates it to this app's schema, ready to restore; refuses it otherwise. */
    fun check(staged: Path) {
        validate(staged)
        migrate(staged)
        refuseForeignSchema(staged)
    }

    /** Refuses [staged] unless it is a SQLite file, whole, with the live database's page size. */
    private fun validate(staged: Path) {
        val header = Files.newInputStream(staged).use { it.readNBytes(SQLITE_HEADER.size) }
        if (!header.contentEquals(SQLITE_HEADER)) refuse("The file is not a SQLite database.")
        val (integrity, pageSize) = try {
            UntrustedSqlite(staged).connection.use { connection ->
                connection.single("PRAGMA integrity_check") to connection.single("PRAGMA page_size")
            }
        } catch (error: SQLException) {
            refuse("The file is damaged: ${error.message}", error)
        }
        if (integrity != "ok") refuse("The file is damaged: $integrity")
        val livePageSize = dataSource.connection.use { it.single("PRAGMA page_size") }
        if (pageSize != livePageSize) {
            refuse(
                "The file's pages are $pageSize bytes, and this app's database's $livePageSize: " +
                    "it isn't a backup of this app.",
            )
        }
    }

    /**
     * Refuses [staged] unless Flyway knows its history as this app's, then migrates it ([migrateStaged]),
     * and leaves it in rollback-journal mode, which the read-only connection `DB.restore` opens on it
     * reads with no write-ahead log beside it.
     */
    private fun migrate(staged: Path) {
        migrateStaged(flyway, UntrustedSqlite(staged))
        UntrustedSqlite(staged).connection.use { it.single("PRAGMA journal_mode=DELETE") }
    }

    /**
     * Refuses [staged] when, migrated, it has a trigger or view that the live database, at the same
     * schema version, doesn't have as it is: the app's own connections trust the schema, and would
     * run a trigger a crafted file brought with every write.
     */
    private fun refuseForeignSchema(staged: Path) {
        val own = dataSource.connection.use(::triggersAndViews)
        val foreign = UntrustedSqlite(staged).connection.use(::triggersAndViews) - own
        if (foreign.isNotEmpty()) {
            refuse(
                "The file has triggers or views this app's database doesn't: " +
                    "${foreign.map { it.first }.sorted().joinToString()}. It isn't a backup of this app.",
            )
        }
    }

    private companion object {
        val SQLITE_HEADER = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)
    }
}

/** The database's triggers and views, each by name and the SQL that made it. */
private fun triggersAndViews(connection: Connection): Set<Pair<String, String>> =
    connection.createStatement().use { statement ->
        statement.executeQuery("SELECT name, sql FROM sqlite_schema WHERE type IN ('trigger', 'view')").use { rows ->
            generateSequence { if (rows.next()) rows.getString(1) to rows.getString(2) else null }.toSet()
        }
    }

/** The first column of the first row [sql] answers. */
internal fun Connection.single(sql: String): String = createStatement().use { statement ->
    statement.executeQuery(sql).use { rows ->
        rows.next()
        rows.getString(1)
    }
}

/** Runs [sql], a statement that answers no rows. */
internal fun Connection.run(sql: String) {
    createStatement().use { it.execute(sql) }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/BackupController.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import java.nio.file.Files
import kotlin.io.path.deleteIfExists
import org.springframework.http.ContentDisposition
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.http.ProblemDetail
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** Where a restore kept the data it replaced. */
data class Restored(val safetyCopy: String)

/**
 * What the shell asks before its dialogs: the largest file, in bytes, a restore takes, a backup's
 * file [extension], and where a restore keeps the data it replaces ([BackupFormat.safetyCopies]).
 */
data class Limits(val maxRestoreSize: Long, val extension: String, val safetyCopies: String)

/**
 * Backup and restore, as the desktop shell's File ▸ Back up… and File ▸ Restore… call them
 * (skrymer-ai ADR 0035, ADR 0039), the same for either database [Backups] runs on. Only the
 * shell's own token reaches them (LocalApiSecurity), never the UI's or the API key. No file path
 * crosses HTTP: a backup is the response's body, a restore the request's, and the shell reads and
 * writes the user's files.
 */
@RestController
@RequestMapping("/api/backup")
class BackupController(private val backups: Backups) {
    /**
     * The live database, backed up while the app keeps serving. SQLite's backup API and pg_dump each
     * write a file, so the backup is staged in the staging folder, then sent and deleted.
     */
    @GetMapping
    fun backUp(response: HttpServletResponse) {
        val file = backups.stagingFile("backup")
        try {
            backups.backUpTo(file)
            response.contentType = backups.format.mediaType
            response.setContentLengthLong(Files.size(file))
            response.setHeader(
                HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment().filename("backup.${backups.format.extension}").build().toString(),
            )
            Files.copy(file, response.outputStream)
        } finally {
            file.deleteIfExists()
        }
    }

    /** The restore's size limit, which the shell checks a file against before uploading it, and the backups' format. */
    @GetMapping("/limits")
    fun limits(): Limits = Limits(backups.maxRestoreSize, backups.format.extension, backups.format.safetyCopies)

    /** Replaces the live data with the backup in the request's body, once it passes every check. */
    @PutMapping
    fun restore(request: HttpServletRequest): Restored =
        Restored(backups.restore(request.inputStream, request.contentLengthLong))

    @ExceptionHandler
    fun refused(error: RestoreRefused): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.UNPROCESSABLE_CONTENT, error.message.orEmpty())

    @ExceptionHandler
    fun blocked(error: RestoreBlocked): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, error.message.orEmpty())

    @ExceptionHandler
    fun tooLarge(error: RestoreTooLarge): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.CONTENT_TOO_LARGE, error.message.orEmpty())

    @ExceptionHandler
    fun noRoom(error: RestoreNoRoom): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.INSUFFICIENT_STORAGE, error.message.orEmpty())
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/BackupProperties.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import java.nio.file.Path
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.util.unit.DataSize

/**
 * Backup and restore's settings (skrymer-ai ADR 0035).
 *
 * [maxRestoreSize] is the largest file a restore takes; the shell asks it before uploading. A restore
 * needs room for the upload and a safety copy, so the limit keeps a stray upload from filling the
 * disk; 1GB is far beyond a desktop app's data. Raise `app.backup.max-restore-size` for an app whose
 * data outgrows it.
 *
 * [stagingDir] is where a backup on its way out and an upload on its way in are staged, the
 * temporary folder unless set: it needs room for one copy of the data. [busyRetries] is how many
 * times, 100ms apart, a backup or restore tries again while another connection holds a lock it
 * needs, beyond the database's own busy timeout on each.
 */
@ConfigurationProperties("app.backup")
data class BackupProperties(
    val maxRestoreSize: DataSize = DataSize.ofGigabytes(1),
    val stagingDir: Path = Path.of(System.getProperty("java.io.tmpdir")),
    val busyRetries: Int = 50,
)
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/DataRestored.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

/**
 * Published once a restore has replaced the live data (skrymer-ai ADR 0035). Anything that keeps the
 * database's data in memory, such as the API key's hash, listens for it and reads the data again.
 */
data object DataRestored
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/localapi/LocalApiSecurityTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import com.initech.desk.jooq.tables.references.API_KEY
import java.security.MessageDigest
import java.util.HexFormat
import org.assertj.core.api.Assertions.assertThat
import org.jooq.DSLContext
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpMethod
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
    lateinit var dsl: DSLContext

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
        dsl.deleteFrom(API_KEY).execute()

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
        val row = dsl.selectFrom(API_KEY).fetchSingle()

        // Then it holds the key's hash and its first characters, and the key nowhere
        val sha256 = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())
        assertThat(row.sha256).isEqualTo(HexFormat.of().formatHex(sha256))
        assertThat(row.prefix).isEqualTo(key.take(PREFIX_LENGTH))
        assertThat(row.intoList().map { it.toString() }).noneMatch { it.contains(key) }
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
        dsl.deleteFrom(API_KEY).execute()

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
        mvc.method(method).uri(API_KEY_PATH).with(localCaller(token)).exchange()

    /** A new API key, generated as the shell asks for one, with its own token. */
    private fun generate(): String {
        val result = apiKey(HttpMethod.POST, TEST_SHELL_TOKEN)
        assertThat(result).hasStatusOk()
        return json.readTree(result.response.contentAsString).get("key").asString()
    }
}

private const val LOOPBACK = "127.0.0.1:$TEST_PORT"
private const val HEALTH = "/api/actuator/health"
private const val API_KEY_PATH = "/api/auth/api-key"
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
cat > backend/src/test/kotlin/com/initech/desk/localapi/LocalMcpClient.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import io.modelcontextprotocol.client.McpClient
import io.modelcontextprotocol.client.McpSyncClient
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport
import io.modelcontextprotocol.client.transport.McpHttpClientTransportAuthorizationException
import java.net.http.HttpRequest
import java.time.Duration
import org.springframework.http.HttpHeaders

/**
 * An MCP client of the backend's `/mcp` endpoint on the loopback [port], as an agent such as Claude
 * Code connects to it (skrymer-ai ADR 0036): the MCP Java SDK's streamable HTTP transport, with
 * [token] as its bearer credential, none when null, [origin] as its Origin when given, and [endpoint]
 * the path MCP is served at. Close it after use; `initialize()` connects it.
 */
fun localMcpClient(port: Int, token: String?, origin: String? = null, endpoint: String = "/mcp"): McpSyncClient {
    // Every request the transport sends starts from a copy of this one.
    val request = HttpRequest.newBuilder()
    if (token != null) request.header(HttpHeaders.AUTHORIZATION, "Bearer $token")
    if (origin != null) request.header(HttpHeaders.ORIGIN, origin)
    val transport = HttpClientStreamableHttpTransport.builder("http://127.0.0.1:$port")
        .endpoint(endpoint)
        .requestBuilder(request)
        .build()
    return McpClient.sync(transport).requestTimeout(Duration.ofSeconds(10)).build()
}

/** The HTTP status the MCP endpoint refused [call] with, as the client saw it; null when it went through. */
fun refusedStatus(call: () -> Unit): Int? =
    try {
        call()
        null
    } catch (failure: Exception) {
        generateSequence<Throwable>(failure) { it.cause }
            .filterIsInstance<McpHttpClientTransportAuthorizationException>()
            .firstOrNull()?.responseInfo?.statusCode()
            ?: throw failure
    }
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/localapi/McpEndpointGuardsTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import java.net.Socket
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort

/**
 * The guards on the MCP endpoint, `/mcp`, through a real MCP client over the backend's socket
 * (skrymer-ai ADR 0036): the local API's Host and Origin checks, and the API key alone, since an
 * agent is an external caller. Neither of the shell's tokens reaches it: the shell has no use for
 * MCP, and the renderer's calls never leave `/api`.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class McpEndpointGuardsTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    @Value("\${spring.application.name}")
    lateinit var appName: String

    @Test
    fun `an agent with the API key connects`() {
        // Given a key generated, as the user does in Settings ▸ API key…
        val key = keys.generate().key

        // When an MCP client connects with it, sending no Origin
        val result = localMcpClient(port, key).use { it.initialize() }

        // Then the server answers its handshake, by the app's name
        assertThat(result.serverInfo().name()).isEqualTo(appName)
    }

    @Test
    fun `an agent with no credential, or a wrong key, is refused as unauthorised`() {
        // Given a key generated, and clients without credentials and with a wrong key
        keys.generate()
        val tokens = listOf(null, "api_${"x".repeat(43)}")

        // When each connects
        val statuses = tokens.map { token -> refusedStatus { localMcpClient(port, token).use { it.initialize() } } }

        // Then each is refused with 401
        assertThat(statuses).containsOnly(UNAUTHORIZED)
    }

    @Test
    fun `neither the UI's token nor the shell's own reaches MCP`() {
        // Given the tokens the shell passes the backend, which the test context holds

        // When an MCP client connects with each
        val statuses = listOf(TEST_UI_TOKEN, TEST_SHELL_TOKEN).map { token ->
            refusedStatus { localMcpClient(port, token).use { it.initialize() } }
        }

        // Then each is forbidden
        assertThat(statuses).containsOnly(FORBIDDEN)
    }

    @Test
    fun `an agent sending a foreign origin is refused, though it has the key`() {
        // Given a key generated, and a page on another site, and an opaque origin
        val key = keys.generate().key
        val origins = listOf("https://attacker.example", "null")

        // When an MCP client connects with the key from each
        val statuses = origins.map { origin ->
            refusedStatus { localMcpClient(port, key, origin).use { it.initialize() } }
        }

        // Then each is forbidden
        assertThat(statuses).containsOnly(FORBIDDEN)
    }

    @Test
    fun `a request for a foreign host is refused as misdirected, though it has the key`() {
        // Given a key generated, and an initialize request a rebound DNS name sent
        val key = keys.generate().key

        // When it is sent to the backend's socket naming that host, which an HTTP client won't set, so by hand
        val status = statusOfInitialize(host = "attacker.example:$port", key = key)

        // Then it is refused as misdirected
        assertThat(status).isEqualTo(MISDIRECTED)
    }

    /** The status `/mcp` answers an initialize request with [key] naming [host], written on a socket of its own. */
    private fun statusOfInitialize(host: String, key: String): Int {
        val body = """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25",""" +
            """"capabilities":{},"clientInfo":{"name":"test","version":"1"}}}"""
        Socket("127.0.0.1", port).use { socket ->
            val head = listOf(
                "POST /mcp HTTP/1.1",
                "Host: $host",
                "Authorization: Bearer $key",
                "Content-Type: application/json",
                "Accept: application/json, text/event-stream",
                "Content-Length: ${body.toByteArray().size}",
                "Connection: close",
            )
            // A backend that never answers fails the test in seconds, rather than hanging it.
            socket.soTimeout = SOCKET_TIMEOUT_MS
            socket.getOutputStream().write((head.joinToString(CRLF, postfix = CRLF + CRLF) + body).toByteArray())
            val statusLine = socket.getInputStream().bufferedReader().readLine()
            assertThat(statusLine).describedAs("the backend's status line").isNotNull()
            return statusLine.split(' ')[1].toInt()
        }
    }
}

/**
 * The guards on MCP served at another path than `/mcp`: the API key alone still reaches it, since the
 * local API's rule follows Spring AI's endpoint property rather than naming the path.
 */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = ["spring.ai.mcp.server.streamable-http.mcp-endpoint=$MOVED_ENDPOINT"],
)
class McpEndpointMovedTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    @Test
    fun `MCP at another path still takes the API key alone, refusing the UI's token and the shell's`() {
        // Given MCP served at another path, and a key generated
        val key = keys.generate().key

        // When an MCP client connects there with the key, and with each of the shell's tokens
        val withKey = refusedStatus { localMcpClient(port, key, endpoint = MOVED_ENDPOINT).use { it.initialize() } }
        val withTokens = listOf(TEST_UI_TOKEN, TEST_SHELL_TOKEN).map { token ->
            refusedStatus { localMcpClient(port, token, endpoint = MOVED_ENDPOINT).use { it.initialize() } }
        }

        // Then the key connects, and each token is forbidden
        assertThat(withKey).isNull()
        assertThat(withTokens).containsOnly(FORBIDDEN)
    }
}

private const val MOVED_ENDPOINT = "/agents/mcp"
private const val SOCKET_TIMEOUT_MS = 10_000
private const val CRLF = "\r\n"
private const val MISDIRECTED = 421
private const val FORBIDDEN = 403
private const val UNAUTHORIZED = 401
SCAFFOLD_EOF
mkdir -p backend/src/test/resources
cat > backend/src/main/kotlin/com/initech/desk/localapi/McpTransport.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import io.modelcontextprotocol.spec.McpStreamableServerSession
import io.modelcontextprotocol.spec.McpStreamableServerTransportProvider
import java.util.Collections
import java.util.WeakHashMap
import org.springframework.ai.mcp.server.webmvc.transport.WebMvcStreamableServerTransportProvider
import org.springframework.context.SmartLifecycle
import org.springframework.context.annotation.Primary
import org.springframework.context.event.EventListener
import org.springframework.stereotype.Component
import org.slf4j.LoggerFactory
import reactor.core.publisher.Mono
import reactor.core.scheduler.Schedulers

/**
 * MCP's transport, Spring AI's streamable HTTP one serving `/mcp`, with the sessions agents open on
 * it closed when they must be (skrymer-ai ADR 0036):
 * - when the API key is regenerated ([ApiKeyRegenerated]): an agent's next request with the old key
 *   is refused, as every request with it is, and its open stream's close starts now rather than
 *   waiting for it to next write;
 * - as the app stops, before the web server's graceful shutdown waits for the requests still open.
 *   Spring AI gives the STREAMABLE transport no lifecycle, so an agent's open stream would hold the
 *   app's quit for the whole shutdown phase. The default phase stops before the graceful shutdown's.
 *
 * The MCP server runs on this, the primary transport, and so hands it the factory that starts each
 * session, which it wraps to keep the sessions it starts ([OpenSessions]); Spring AI's provider still
 * serves `/mcp`.
 */
@Component
@Primary
class McpTransport(private val provider: WebMvcStreamableServerTransportProvider) :
    McpStreamableServerTransportProvider by provider,
    SmartLifecycle {
    private val sessions = OpenSessions()

    @Volatile
    private var running = false

    override fun setSessionFactory(factory: McpStreamableServerSession.Factory) =
        provider.setSessionFactory { request -> factory.startSession(request).also { sessions.add(it.session()) } }

    /** Closes every session open now, ending its streams; the agents behind them reconnect with the new key. */
    @EventListener(ApiKeyRegenerated::class)
    fun closeSessions() = sessions.closeAll()

    override fun closeGracefully(): Mono<Void> = provider.closeGracefully().doOnSuccess { sessions.clear() }

    override fun start() {
        running = true
    }

    /** Closes the transport, and every session's streams with it; requests from then on are answered 503. */
    override fun stop() {
        if (running) {
            running = false
            closeGracefully().block()
        }
    }

    override fun isRunning() = running

    override fun getPhase() = SmartLifecycle.DEFAULT_PHASE

    /** Skipped when a context is paused, as the tests' cached ones are: a closed transport never reopens. */
    override fun isPauseable() = false
}

/**
 * The sessions [McpTransport] has started, held weakly, so one the provider drops on its own, deleted
 * by its agent, is let go. The garbage collector may clear one at any moment, even between counting
 * the sessions and walking them: a WeakHashMap "may behave as though an unknown thread is silently
 * removing entries" (https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/WeakHashMap.html).
 */
internal class OpenSessions {
    private val held: MutableSet<McpStreamableServerSession> =
        Collections.synchronizedSet(Collections.newSetFromMap(WeakHashMap()))

    fun add(session: McpStreamableServerSession) {
        held.add(session)
    }

    /** How many sessions WeakHashMap counts now, which includes one the collector cleared but hasn't queued yet. */
    fun counted(): Int = held.size

    /**
     * Every session still held, each let go. Copied by a loop, which asks `hasNext()` before each
     * `next()`, and WeakHashMap's `hasNext()` holds the key it found. Kotlin's `toList()` takes a lone
     * session with `iterator().next()` once `size` says 1, but `size` still counts an entry the
     * collector cleared and hasn't queued yet, so `next()` threw NoSuchElementException (skrymer-ai #341).
     */
    fun takeAll(): List<McpStreamableServerSession> = synchronized(held) {
        buildList { for (session in held) add(session) }.also { held.clear() }
    }

    /**
     * Starts closing every session still held, each on a boundedElastic worker, and doesn't await the
     * closes, as Spring AI's provider closes a session it evicts. Until a session's close runs, its
     * old stream can still carry what the server pushes, though every new request needs the new key.
     * The SDK closes a session's stream under the lock its writes hold, so awaiting would let one
     * stuck writing to an agent that stopped reading hold the caller, the request that regenerated the
     * key, and every session after it. Such a close holds its worker until the write gives up, one
     * worker per stuck session, which is accepted: no timeout would free it, since the SDK's lock isn't
     * interruptible. A close that fails is logged.
     */
    fun closeAll() {
        for (session in takeAll()) {
            Mono.defer { session.closeGracefully() }
                .subscribeOn(Schedulers.boundedElastic())
                .subscribe({}, { failure -> log.warn("MCP session {} didn't close", session.id, failure) })
        }
    }

    fun clear() = held.clear()

    private companion object {
        val log = LoggerFactory.getLogger(OpenSessions::class.java)
    }
}
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/localapi/McpSessionsTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import com.initech.desk.Application
import io.modelcontextprotocol.server.McpSyncServer
import java.io.InputStream
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import kotlin.time.measureTime
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.builder.SpringApplicationBuilder
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.http.HttpHeaders
import tools.jackson.databind.json.JsonMapper

/**
 * The sessions agents hold on `/mcp` (skrymer-ai ADR 0036): regenerating the API key closes them,
 * streams and all, and so does quitting the app, before the web server's graceful shutdown waits for
 * the requests still open, which an agent's stream would hold for the whole shutdown phase.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class McpSessionsTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    @Autowired
    lateinit var server: McpSyncServer

    @Test
    fun `regenerating the API key closes an agent's open stream, and refuses its next request`() {
        // Given an agent's session on the key generated, with its stream open
        val session = McpSession.open(port, keys.generate().key)
        val stream = session.listen(server)

        // When the user regenerates the key
        keys.generate()

        // Then the stream ends, and the agent's next request, with the old key, is refused as unauthorised
        assertThat(stream.endsWithin(STREAM_ENDS)).isTrue()
        assertThat(session.ping()).isEqualTo(UNAUTHORIZED)
    }

    @Test
    fun `quitting with an agent's stream open stops the app in seconds, not the shutdown phase`() {
        // Given the app running on its own, and an agent's session on it with its stream open
        val app = SpringApplicationBuilder(Application::class.java)
            .run("--app.data-dir=build/test-data/mcp-${UUID.randomUUID()}")
        val port = app.environment.getRequiredProperty("local.server.port", Int::class.java)
        val session = McpSession.open(port, app.getBean(ApiKeys::class.java).generate().key)
        val stream = session.listen(app.getBean(McpSyncServer::class.java))

        // When the app is closed, as the shell's SIGTERM closes it
        val took = measureTime { app.close() }

        // Then it stopped well within the 20s shutdown phase, its stream ended by the server
        assertThat(took).isLessThan(QUIT_TAKES)
        assertThat(stream.endsWithin(STREAM_ENDS)).isTrue()
    }
}

/** A session on `/mcp` at the loopback [port], opened with [key], as an agent holds one, over plain HTTP. */
private class McpSession(val port: Int, val key: String, val id: String, val version: String) {
    /**
     * The session's stream for the server's own messages, its GET, once open. The server sends no
     * headers until its first message, so [server] tells every session its tools changed until this
     * one's stream carries it.
     */
    fun listen(server: McpSyncServer): McpStream {
        val response = http.sendAsync(request().header(HttpHeaders.ACCEPT, EVENT_STREAM).GET().build(), BODY)
        val deadline = TimeSource.Monotonic.markNow() + STREAM_ENDS
        while (!response.isDone && deadline.hasNotPassedNow()) {
            server.notifyToolsListChanged()
            Thread.sleep(NOTIFY_EVERY_MS)
        }
        assertThat(response.getNow(null)?.statusCode()).describedAs("the stream's status").isEqualTo(OK)
        return McpStream(response.join().body())
    }

    /** The status a ping in this session is answered with. */
    fun ping(): Int = post(request(), """{"jsonrpc":"2.0","id":2,"method":"ping"}""").statusCode()

    private fun request() = HttpRequest.newBuilder(endpoint(port))
        .header(HttpHeaders.AUTHORIZATION, "Bearer $key")
        .header("Mcp-Session-Id", id)
        .header("MCP-Protocol-Version", version)

    companion object {
        private val http: HttpClient = HttpClient.newHttpClient()
        private val json = JsonMapper()

        /** A session [key] opens: initialize, at the version the server answers, then the client's acknowledgement. */
        fun open(port: Int, key: String): McpSession {
            val initialize = """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":""" +
                """"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}"""
            val start = HttpRequest.newBuilder(endpoint(port)).header(HttpHeaders.AUTHORIZATION, "Bearer $key")
            val opened = post(start, initialize)
            assertThat(opened.statusCode()).isEqualTo(OK)
            val id = opened.headers().firstValue("Mcp-Session-Id").orElseThrow()
            val version = json.readTree(opened.body().readAllBytes())["result"]["protocolVersion"].asString()
            val session = McpSession(port, key, id, version)
            val initialized = post(session.request(), """{"jsonrpc":"2.0","method":"notifications/initialized"}""")
            assertThat(initialized.statusCode()).isEqualTo(ACCEPTED)
            return session
        }

        private fun post(request: HttpRequest.Builder, body: String): HttpResponse<InputStream> = http.send(
            request.header(HttpHeaders.CONTENT_TYPE, "application/json")
                .header(HttpHeaders.ACCEPT, "application/json, $EVENT_STREAM")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build(),
            BODY,
        )

        private fun endpoint(port: Int) = URI.create("http://127.0.0.1:$port/mcp")
    }
}

/** An open stream of server-sent events, read to its end on a thread of its own. */
private class McpStream(body: InputStream) {
    private val ended = CompletableFuture.runAsync { body.use { while (it.read() != -1) Unit } }

    /** Whether the server ended the stream within [timeout]. */
    fun endsWithin(timeout: kotlin.time.Duration): Boolean =
        runCatching { ended.get(timeout.inWholeMilliseconds, TimeUnit.MILLISECONDS) }.isSuccess
}

private val BODY = HttpResponse.BodyHandlers.ofInputStream()
private val STREAM_ENDS = 5.seconds
private val QUIT_TAKES = 10.seconds
private const val NOTIFY_EVERY_MS = 100L
private const val EVENT_STREAM = "text/event-stream"
private const val OK = 200
private const val ACCEPTED = 202
private const val UNAUTHORIZED = 401
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/localapi/OpenSessionsTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import io.modelcontextprotocol.spec.McpSchema
import io.modelcontextprotocol.spec.McpStreamableServerSession
import java.lang.ref.Reference
import java.lang.ref.WeakReference
import java.time.Duration
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import reactor.core.publisher.Mono

/**
 * The sessions MCP's transport holds weakly, which the garbage collector may clear at any moment:
 * closing them, as a new API key does, takes whatever is left, never failing on one cleared midway,
 * and starts each close without awaiting it, so one that blocks or fails never holds the caller.
 */
class OpenSessionsTest {
    @Test
    fun `taking the sessions just after the collector clears the only one is never an error`() {
        // Given sessions held, each round only one, which nothing else holds, as one its agent deleted
        val sessions = OpenSessions()

        // When the collector clears it, and the sessions are taken at once, before it has tidied up after it
        val rounds = List(ROUNDS) {
            collect(addUnheld(sessions))
            // Still counted though cleared: the window in which toList() reached for an element that wasn't there
            val inWindow = sessions.counted() == 1
            inWindow to runCatching { sessions.takeAll() }
        }

        // Then every take succeeded, with nothing left to hand over
        val taken = rounds.map { (_, take) -> take }
        assertThat(taken.mapNotNull { it.exceptionOrNull() }).isEmpty()
        assertThat(taken.map { it.getOrNull() }).containsOnly(emptyList())
        // And at least one take came in that window, else this run proved nothing about it: skipped, not passed
        assumeTrue(rounds.any { (inWindow, _) -> inWindow }) {
            "no round took the sessions while a cleared one was still counted, so the race was never reached"
        }
    }

    @Test
    fun `a session still held is handed over, once, beside one the collector cleared`() {
        // Given a session held, as one its agent keeps open, and another that nothing holds, since cleared
        val sessions = OpenSessions()
        val open = session()
        sessions.add(open)
        collect(addUnheld(sessions))

        // When the sessions are taken twice
        val first = sessions.takeAll()
        val second = sessions.takeAll()

        // Then the first take hands over the held one alone, and the second has nothing left
        assertThat(first).containsExactly(open)
        assertThat(second).isEmpty()
    }

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `closing the sessions holds the caller on none, though one's close blocks and another's throws`() {
        // Given a session whose close blocks its thread, as the SDK's waits on a write stuck under its lock,
        // one whose close throws, and another
        val sessions = OpenSessions()
        val release = CountDownLatch(1)
        val closed = CountDownLatch(1)
        val stuck = session { Mono.fromRunnable { release.await() } }
        val failing = session { error("the session's close failed") }
        val other = session { Mono.fromRunnable { closed.countDown() } }
        listOf(stuck, failing, other).forEach(sessions::add)

        try {
            // When they are closed
            sessions.closeAll()

            // Then closing returned, and the other closes
            assertThat(closed.await(CLOSED_WITHIN.inWholeMilliseconds, TimeUnit.MILLISECONDS)).isTrue()
        } finally {
            release.countDown()
        }
        // Each was held throughout, so the collector never took one from the sessions
        Reference.reachabilityFence(listOf(stuck, failing, other))
    }

    /** A session the server might start, closing as [closes] says, else as the SDK does. */
    private fun session(closes: (() -> Mono<Void>)? = null) = object : McpStreamableServerSession(
        UUID.randomUUID().toString(),
        McpSchema.ClientCapabilities.builder().build(),
        McpSchema.Implementation.builder("agent", "1").build(),
        Duration.ofSeconds(1),
        emptyMap(),
        emptyMap(),
    ) {
        override fun closeGracefully(): Mono<Void> = closes?.invoke() ?: super.closeGracefully()
    }

    /**
     * Adds a session that nothing else holds once this returns, and a reference that tells when the
     * collector has cleared it: made here, so no local of the test's own holds it.
     */
    private fun addUnheld(sessions: OpenSessions): WeakReference<*> {
        val session = session()
        sessions.add(session)
        return WeakReference(session)
    }

    /**
     * Allocates until the collector has cleared [cleared]: a young collection, cheaper than a full one.
     * Should the session have reached the old generation, which a young collection leaves alone, it
     * asks for full collections once allocating has gone on a while: the one place a test needs them.
     */
    @Suppress("ExplicitGarbageCollectionCall")
    private fun collect(cleared: WeakReference<*>) {
        val started = TimeSource.Monotonic.markNow()
        while (cleared.get() != null) {
            check(started.elapsedNow() < COLLECTED_WITHIN) { "the collector never cleared the session" }
            if (started.elapsedNow() < YOUNG_FOR) garbage = ByteArray(GARBAGE_BYTES) else System.gc()
        }
    }

    private companion object {
        /** Where each allocation goes, so the compiler can't drop it as unused. */
        @Volatile
        var garbage = ByteArray(0)
    }
}

// toList() threw in about half the rounds (43 to 61 in 100, measured): all 20 missing it is about one run in 100,000.
private const val ROUNDS = 20
private const val GARBAGE_BYTES = 1 shl 16
private val YOUNG_FOR = 1.seconds
private val COLLECTED_WITHIN = 10.seconds
private val CLOSED_WITHIN = 5.seconds
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/greeting/domain/Greeting.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.domain

/**
 * A greeting: the example domain, pure Kotlin, which the REST endpoint reaches through the service,
 * as an MCP tool does too when the app serves MCP (skrymer-ai ADR 0036). Replace it with the app's own.
 */
data class Greeting(val message: String) {
    companion object {
        /** The greeting for [name], trimmed; a blank name greets the world. */
        fun of(name: String): Greeting = Greeting("Hello, ${name.trim().ifEmpty { "world" }}!")
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/greeting/service/Greetings.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.service

import com.initech.desk.greeting.domain.Greeting
import org.springframework.stereotype.Service

/**
 * Greets: the one use case behind the inbound adapters, the REST controller and, when the app serves
 * MCP, the MCP tool, so an agent and the UI get the same answer (skrymer-ai ADR 0036).
 */
@Service
class Greetings {
    fun greet(name: String): Greeting = Greeting.of(name)
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/greeting/api/GreetingController.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.api

import com.initech.desk.greeting.domain.Greeting
import com.initech.desk.greeting.service.Greetings
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController

/** The example's REST endpoint, for the UI and scripts; GreetingTools, when the app serves MCP, is its MCP twin. */
@RestController
@RequestMapping("/api/greetings")
class GreetingController(private val greetings: Greetings) {
    @GetMapping
    fun greet(@RequestParam(defaultValue = "") name: String): Greeting = greetings.greet(name)
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/greeting/api/GreetingTools.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.api

import com.initech.desk.greeting.domain.Greeting
import com.initech.desk.greeting.service.Greetings
import org.springframework.ai.mcp.annotation.McpTool
import org.springframework.ai.mcp.annotation.McpToolParam
import org.springframework.stereotype.Component

/**
 * The example's MCP tools, for AI agents at `/mcp` (skrymer-ai ADR 0036): an inbound adapter beside
 * GreetingController, calling the same service, so the two answer alike. A tool's description is
 * what the agent reads to choose it.
 */
@Component
class GreetingTools(private val greetings: Greetings) {
    @McpTool(
        name = "greet",
        description = "Greets a person by name; a blank name greets the world.",
        annotations = McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false, openWorldHint = false),
    )
    fun greet(
        @McpToolParam(description = "The name of the person to greet", required = false) name: String?,
    ): Greeting = greetings.greet(name.orEmpty())
}
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/greeting/domain/GreetingTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.domain

import kotlin.test.Test
import kotlin.test.assertEquals

/** The example domain's one rule: whom a greeting greets (skrymer-ai ADR 0036). */
class GreetingTest {
    @Test
    fun `a greeting greets the name given, trimmed`() {
        // Given a name with spaces around it
        val name = "  Ada "

        // When it is greeted
        val greeting = Greeting.of(name)

        // Then the greeting names it without them
        assertEquals("Hello, Ada!", greeting.message)
    }

    @Test
    fun `a blank name greets the world`() {
        // Given no name, and one of spaces alone
        val names = listOf("", "   ")

        // When each is greeted
        val messages = names.map { Greeting.of(it).message }

        // Then each greets the world
        assertEquals(listOf("Hello, world!", "Hello, world!"), messages)
    }
}
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/greeting/api/GreetingControllerTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.api

import com.initech.desk.localapi.localCaller
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.test.web.servlet.assertj.MockMvcTester

/** The example endpoint, `GET /api/greetings`, which the UI calls through the client generated from openapi.json. */
@SpringBootTest
@AutoConfigureMockMvc
class GreetingControllerTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Test
    fun `the endpoint greets the name it is given`() {
        // Given a name

        // When the UI asks for its greeting
        val result = mvc.get().uri("/api/greetings").param("name", "Ada").with(localCaller()).exchange()

        // Then the greeting comes back
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, Ada!"}""")
    }

    @Test
    fun `the endpoint greets the world when no name is given`() {
        // Given no name

        // When the UI asks for a greeting
        val result = mvc.get().uri("/api/greetings").with(localCaller()).exchange()

        // Then the world is greeted
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, world!"}""")
    }
}
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/greeting/api/GreetingToolsTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.api

import com.initech.desk.localapi.ApiKeys
import com.initech.desk.localapi.localMcpClient
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest
import io.modelcontextprotocol.spec.McpSchema.TextContent
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import tools.jackson.databind.json.JsonMapper

/**
 * The example's MCP tool, `greet`, as an agent calls it through a real MCP client over the backend's
 * socket, with the API key (skrymer-ai ADR 0036): it is listed, and answers what the REST endpoint
 * answers, since both call the same service.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class GreetingToolsTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    private val json = JsonMapper()

    @Test
    fun `an agent with the API key lists the greet tool and calls it, getting what the REST endpoint answers`() {
        // Given a key generated, and a client connected with it
        val key = keys.generate().key
        localMcpClient(port, key).use { client ->
            client.initialize()

            // When the agent lists the tools, and calls greet for a name
            val tools = client.listTools().tools()
            val result = client.callTool(CallToolRequest("greet", mapOf("name" to "Ada")))

            // Then greet is listed, read-only, and its answer is the REST endpoint's for the same name
            val greet = tools.single { it.name() == "greet" }
            assertThat(greet.annotations().readOnlyHint()).isTrue()
            assertThat(result.isError()).isNotEqualTo(true)
            val text = (result.content().single() as TextContent).text()
            assertThat(json.readTree(text)).isEqualTo(json.readTree(rest("/api/greetings?name=Ada", key)))
        }
    }

    /** What the REST endpoint at [path] answers a script with [key]. */
    private fun rest(path: String, key: String): String {
        val request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:$port$path"))
            .header("Authorization", "Bearer $key")
            .build()
        val response = HttpClient.newHttpClient().use { it.send(request, HttpResponse.BodyHandlers.ofString()) }
        assertThat(response.statusCode()).isEqualTo(200)
        return response.body()
    }
}
SCAFFOLD_EOF
cat > backend/src/test/resources/test-local-api.properties <<'SCAFFOLD_EOF'
# The local API's tokens in every test context, which only the test classpath has: application.properties
# imports it, and LocalCaller.kt's localCaller() sends them (skrymer-ai ADR 0034).
app.local-api.ui-token=test-ui-token
app.local-api.shell-token=test-shell-token
# A free port for every app the tests start, not application.properties' fixed one, which the running
# app holds. An imported file outranks the file importing it, though not classpath:/config/ or a
# profile's file, so neither may set server.port; SpringApplicationBuilder's properties() would not
# do: it sets default properties, which every file outranks
# (https://docs.spring.io/spring-boot/reference/features/external-config.html).
server.port=0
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
cat > backend/build.gradle.kts <<'SCAFFOLD_EOF'
plugins {
	kotlin("jvm") version "2.4.21"
	kotlin("plugin.spring") version "2.4.21"
	id("org.springframework.boot") version "4.2.0"
	id("io.spring.dependency-management") version "1.1.7"
}

group = "com.initech"
version = "0.0.1-SNAPSHOT"

java {
	toolchain {
		languageVersion = JavaLanguageVersion.of(25)
	}
}

repositories {
	mavenCentral()
}

dependencies {
	implementation("org.springframework.boot:spring-boot-starter-actuator")
	implementation("org.springframework.boot:spring-boot-starter-flyway")
	implementation("org.springframework.boot:spring-boot-starter-jooq")
	implementation("org.springframework.boot:spring-boot-starter-security")
	implementation("org.springframework.boot:spring-boot-starter-webmvc")
	implementation("org.jetbrains.kotlin:kotlin-reflect")
	implementation("tools.jackson.module:jackson-module-kotlin")
	implementation("org.xerial:sqlite-jdbc")
	testImplementation("org.springframework.boot:spring-boot-starter-security-test")
	testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
	testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
	testRuntimeOnly("org.junit.platform:junit-platform-launcher")
	// MCP beside REST, at /mcp, for AI agents (skrymer-ai ADR 0036).
	implementation("org.springframework.ai:spring-ai-starter-mcp-server-webmvc")
}

dependencyManagement {
	imports {
		mavenBom("org.springframework.ai:spring-ai-bom:2.1.0")
	}
}
SCAFFOLD_EOF
cat > backend/src/main/resources/application.properties <<'SCAFFOLD_EOF'
spring.application.name=desk

# The app's data is one SQLite file in app.data-dir: the folder the desktop shell passes, else ./data
# under bootRun. SqliteDataDirectory makes the folder when it is missing.
spring.datasource.url=jdbc:sqlite:${app.data-dir:./data}/app.db
# Only the test classpath has this file, which points app.data-dir under build/ for every runner of
# the tests: Gradle, the IDE, the mutation sweep.
# test-local-api.properties, only on the test classpath too, gives the tests the local API's tokens and a free
# port: imported, it outranks the fixed server.port here, though not classpath:/config/ or a profile's file.
spring.config.import=optional:classpath:test-data.properties,optional:classpath:test-local-api.properties
# SQLite takes one writer at a time, and a transaction that reads then writes can fail at once on
# another connection's write, whatever the timeout, so one pooled connection serialises them
# (https://www.sqlite.org/lang_transaction.html, https://www.sqlite.org/c3ref/busy_handler.html).
spring.datasource.hikari.maximum-pool-size=1
# Code asking for a second connection while the one is held, such as REQUIRES_NEW, waits for it: it
# fails after five seconds rather than the pool's default thirty (skrymer-ai ADR 0030).
spring.datasource.hikari.connection-timeout=5000
# Set on each connection: foreign keys enforced, which SQLite leaves off; the write-ahead log, so a
# reader never blocks the writer; and a wait for a lock another process holds, such as a backup.
spring.datasource.hikari.data-source-properties.foreign_keys=true
spring.datasource.hikari.data-source-properties.journal_mode=WAL
spring.datasource.hikari.data-source-properties.busy_timeout=5000
# The local API (skrymer-ai ADR 0034). The desktop shell passes its per-launch tokens in environment
# variables, APP_LOCALAPI_UITOKEN for the renderer's calls and APP_LOCALAPI_SHELLTOKEN for its own,
# which ps doesn't show and which outrank every properties file, the dev profile's too. No file here
# names a token: without the shell's, only the API key is accepted.
# The only origins a request may name: the app's own page, whose /api calls the shell forwards.
app.local-api.allowed-origins=app://app
# Health answers UP or DOWN and nothing more, to the shell and to callers with the key alike.
management.endpoint.health.show-details=never
management.endpoint.health.show-components=never
# MCP for AI agents, beside REST (skrymer-ai ADR 0036): streamable HTTP at /mcp, which the guards
# above cover and only the API key reaches. Stateful, so a tool can still stream progress or ask the
# user back; clients of the newest revision fall back to it. Never over stdio: a second backend
# would open the same data.
spring.ai.mcp.server.protocol=STREAMABLE
spring.ai.mcp.server.streamable-http.mcp-endpoint=/mcp
spring.ai.mcp.server.name=${spring.application.name}
# A ping down each agent's open stream every 30s, the SDK's own default, which the client must answer
# (https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/ping): a write to a dead
# connection fails, so a socket an agent left without closing isn't held for good.
spring.ai.mcp.server.streamable-http.keep-alive-interval=30s
# The OpenAPI document the tests generate, committed as openapi.json (skrymer-ai ADR 0040), says the responses
# are JSON rather than */*. springdoc is on the tests' classpath alone, so the running app serves no document.
springdoc.default-produces-media-type=application/json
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
app.local-api.allowed-origins=app://app,http://localhost:24321
SCAFFOLD_EOF
cat > desktop/src/main/port.ts <<'SCAFFOLD_EOF'
// The backend's loopback port, as the wizard was answered; DESKTOP_BACKEND_PORT overrides it.
export const BACKEND_PORT = 47321

// The SPA's dev server's port, the same as in frontend/dev-port.ts; DESKTOP_DEV_URL overrides the URL.
export const DEV_PORT = 24321
SCAFFOLD_EOF
cat > desktop/README.md <<'SCAFFOLD_EOF'
# The desktop shell

Electron around the React SPA in `../frontend`, with the Spring Boot backend in `../backend` as its child process (skrymer-ai ADR 0031).

## Running it

- `just up` runs the SPA's Vite dev server, the backend under bootRun, and this shell attached to both.
- `just desktop-built` builds and packages every part, then runs the packaged app as it ships: the shell spawns the backend on the bundled runtime and stops it on quit.
- `pnpm test` runs the unit tests; `pnpm test:e2e` packages the app and drives it with Playwright. On Linux with xvfb installed (`sudo apt install xvfb`) the tests run on a virtual display, so no window opens on your screen and your clipboard stays as it is; `DESKTOP_E2E_HEADED=1 pnpm test:e2e` runs them on your screen, as Playwright's `--debug` and `--ui` need. Without xvfb they run on your screen, and where there is no display either, the run stops.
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
| `DESKTOP_DEV_URL`      | `src/main/port.ts`                                                                  | The SPA's dev server, in attach mode.                                                                                                              |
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
- **A credential.** Every `/api` path, health included, needs `Authorization: Bearer <credential>`: one of the shell's tokens or the API key, else `401`. A new endpoint is protected without a line of configuration.

The shell makes two new 256-bit tokens each time it spawns the backend and passes them in the backend's environment (`APP_LOCALAPI_UITOKEN`, `APP_LOCALAPI_SHELLTOKEN`), never on the command line, where `ps` shows it. Environment variables outrank every properties file, so no profile can replace them, and the shell passes on no `SPRING_*` variable. It adds the **UI token** to each `/api` call it forwards for the renderer, which never sees it. The **shell token** goes only on the main process's own calls, and only it reaches the API key's endpoints (`/api/auth/**`) and backup and restore's (`/api/backup`), which the shell never forwards either.

The backend's tests send their requests through `localCaller()` (`backend/src/test/kotlin/<package>/localapi/LocalCaller.kt`), which gives them the loopback Host and a test token. A test answered `421` or `401` is missing it; never loosen the checks to make one pass.

In dev the tokens are fixed and no secret: the SPA's Vite proxy adds `dev-ui-token-not-a-secret`, the shell sends `dev-shell-token-not-a-secret` for its own calls in attach mode, and only the backend's dev profile (`backend/src/main/resources/config/application-dev.properties`) accepts them, so `just up` works as before. A packaged backend never runs the dev profile, and its jar leaves the file out. Attached to a backend on another port, or a Vite server on another origin, change the profile, the proxy and `DESKTOP_DEV_URL` together.

The **API key** is for scripts and other programs. There's none until you make one, so the API is closed to them by default: choose **Settings ▸ API key…**, then **Generate**. The key is shown once, there; **Copy** puts it on the clipboard. The backend keeps only its SHA-256 and its first 12 characters, which the window shows afterwards to name it. **Regenerate** asks you to confirm, then replaces it, and the old key stops working at once. A script calls the API with it:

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

## Letting an AI agent call the app

Beside REST, the backend serves [MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at `/mcp` over streamable HTTP, the 2025-11-25 revision's transport, which newer clients fall back to, so an agent such as Claude Code can call the app's tools while it runs (skrymer-ai ADR 0036). Only the API key reaches it, behind the same Host and Origin checks: the shell's tokens are refused, and the shell forwards nothing outside `/api`, so the renderer never calls it. Generate a key in **Settings ▸ API key…**, then add the server to Claude Code, with the port from `src/main/port.ts`:

```sh
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <key>"
```

The app must be running for the agent to reach it. Regenerating the key closes the agents' open sessions, and the old key is refused from then on. `claude mcp add` refuses a name it already has and has no option to overwrite it, so remove the server and add it again with the new key (pass `--scope` to both if you added it with one, [Claude Code's MCP docs](https://code.claude.com/docs/en/mcp)):

```sh
claude mcp remove <name>
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <new key>"
```

The example tool, `greet`, calls the same service as `GET /api/greetings` (`backend/src/main/kotlin/<package>/greeting/`). A new tool is an `@McpTool` method on a component beside the REST controllers, calling the same service, never a second way into the domain. There is no stdio server: an agent would start a second backend, and two backends would open the one SQLite file.

## Backing up and restoring

**File ▸ Back up…** saves all the app's data to a file you choose; **File ▸ Restore…** replaces all of it with a backup you choose, once you have confirmed. Both work while the app runs (skrymer-ai ADR 0035). The shell asks the backend with its own token, `GET /api/backup` for a backup, `GET /api/backup/limits` for the restore's size limit, and `PUT /api/backup` with the file's bytes for a restore (`backend/src/main/kotlin/<package>/backup/`), and no file path ever crosses HTTP. Only the shell token reaches them: the renderer's calls are refused, and so is the API key, for now, since a restore replaces everything.

- **A backup** is SQLite's online backup of the live file, every page copied in one step on a connection of its own, so the app keeps serving. Every table is in it, a new one included, with no code to add. It is staged in the temporary folder, `app.backup.staging-dir` to change it, which so needs room for one copy of the data, then sent and deleted. A name typed without an extension is saved as `.db`.
- **A restore** first checks the file's size against the backend's limit, sending nothing when it is over. The backend stages the upload in the staging folder, opens it with its schema untrusted (`trusted_schema` off), and refuses it, the data untouched, unless it is a whole SQLite file (its header and `PRAGMA integrity_check`) with this app's page size and a Flyway history this app knows. One from a newer version of the app is refused, saying so; an older one is migrated to this app's schema, and refused when a migration fails on its data; one with a trigger or view this app's database doesn't have is refused by name. The live data is then saved in `<data folder>/backups/before-restore-<time>.db`, the last three kept, and the backup copied over it in one write transaction: other requests wait for it, and never see half of it. Another program holding the database's lock is refused as such, the safety copy deleted. A small window says it is restoring meanwhile, and the main window reloads on the restored data.
- **The size limit** is 1 GB, `app.backup.max-restore-size`: room for the staged file and the safety copy beside the live one, and no runaway upload fills the disk.

Never copy `app.db` itself while the app runs: the copy can catch it mid-write, and misses what its write-ahead log (`app.db-wal`) still holds. Back up from the menu, or quit the app first.

## When something goes wrong

A splash shows until the backend is healthy. If it can't start (its port is taken, Java or its jar is missing, it exits, or it isn't healthy within two minutes) or it stops later, the shell shows its failure window: the reason, what to do about it, the backend's last log lines, the full log's path, and Restart and Quit. Restart starts the backend again behind the splash; nothing restarts on its own.

The backend's output goes to `backend.log`, and the shell's own events to `desktop.log`, both in the log folder above. Each file is moved aside once it reaches 5 MB, as `.1` and `.2`, so three of each are kept. Writes are held for at most 250 ms and flushed when the shell quits or crashes. In attach mode the backend's output stays in the `just up` terminal, and the failure window says so.

The failure page runs no script. Its preload wires the two buttons to two IPC messages, and the main process acts on one only when it comes from the failure window, at its own `app://failure` origin. The API key window is built the same way, at `app://api-key`.

## The sandbox

Every window is sandboxed, context-isolated, without Node, under a Content Security Policy of its own origin only. The SPA's page also allows a style element carrying the fresh nonce the shell names in it, which `src/main.tsx` hands to get-nonce for Radix and the like to read. On a Linux machine where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 on) and Electron's `chrome-sandbox` isn't setuid root, Chromium's sandbox can't start, so the scripts pass `--no-sandbox` there, never on CI, whose job lifts the restriction instead.
SCAFFOLD_EOF
cat > frontend/vite.config.ts <<'SCAFFOLD_EOF'
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react()],
  server: {
    port: 24321,
    strictPort: true,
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
