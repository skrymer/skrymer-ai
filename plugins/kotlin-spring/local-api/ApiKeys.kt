package {{package}}.localapi

// <backup>
import {{package}}.backup.DataRestored
// </backup>
import {{package}}.jooq.tables.references.API_KEY
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.Base64
import java.util.HexFormat
import org.jooq.DSLContext
import org.springframework.context.ApplicationEventPublisher
// <backup>
import org.springframework.context.event.EventListener
// </backup>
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
 * <backup>
 * A restore, which may bring back another key, clears it ([DataRestored]).
 * </backup>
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

    // <backup>
    /** Forgets the hash in memory once a restore has replaced the data, so the next check reads the restored key's. */
    @EventListener(DataRestored::class)
    fun forget() = synchronized(this) { current = null }
    // </backup>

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
