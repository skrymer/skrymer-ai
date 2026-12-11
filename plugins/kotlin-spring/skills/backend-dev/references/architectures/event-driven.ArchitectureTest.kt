import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import com.lemonappdev.konsist.api.declaration.KoImportDeclaration
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test

/**
 * The project's recorded architecture, as tests: event-driven, with separate read and write models
 * (see the architecture ADR). Each domain is a package holding `domain`, `command`, `query`, `api`,
 * `persistence` and `messaging`, and `shared` holds what every domain uses. A failure is fixed in
 * the code, or by amending the architecture ADR and this test with it; never by weakening a rule
 * to pass.
 */
class ArchitectureTest {
    @Test
    fun `the domain imports no framework type`() {
        files(DOMAIN).assertFalse(additionalMessage = FRAMEWORK_IN_DOMAIN) { file ->
            file.imports.any { import -> import.isJooq() || FRAMEWORKS.any { import.name.startsWith(it) } }
        }
    }

    @Test
    fun `the domain depends on no other layer`() {
        files(DOMAIN).assertFalse(additionalMessage = LAYER_IN_DOMAIN) { file ->
            file.internalImports().any { it.layer != DOMAIN }
        }
    }

    @Test
    fun `a command reads no read model`() {
        files(COMMAND).assertFalse(additionalMessage = QUERY_IN_COMMAND) { file ->
            file.internalImports().any { it.layer == QUERY }
        }
    }

    @Test
    fun `a query changes no write model`() {
        files(QUERY).assertFalse(additionalMessage = WRITE_IN_QUERY) { file ->
            file.internalImports().any { it.layer == COMMAND || it.layer == PERSISTENCE }
        }
    }

    @Test
    fun `a domain reaches another only through its events and read models`() {
        files().assertFalse(additionalMessage = ACROSS_DOMAINS) { file ->
            val own = place(file.packagee?.name.orEmpty())?.domain
            own != null && file.internalImports().any { it.domain != own && it.layer !in setOf(DOMAIN, QUERY) }
        }
    }

    @Test
    fun `within a domain, only messaging imports a broker client`() {
        // App-wide broker configuration, outside every domain's layers, is the edge too.
        files().filter { place(it.packagee?.name.orEmpty()).let { place -> place != null && place.layer != MESSAGING } }
            .assertFalse(additionalMessage = BROKER_OUTSIDE_MESSAGING) { file ->
                file.imports.any { import -> BROKERS.any { import.name.startsWith(it) } }
            }
    }

    @Test
    fun `shared depends on no domain`() {
        files().filter { it.packagee?.name.orEmpty().split('.').contains(SHARED) }
            .assertFalse(additionalMessage = DOMAIN_IN_SHARED) { file -> file.internalImports().isNotEmpty() }
    }

    /**
     * Where a package sits: the domain it belongs to and its layer, or null outside every domain's
     * layers, as in `shared` whatever its subpackages. The last layer segment counts, so a base
     * package such as `com.acme.api` is not taken for a layer.
     */
    private data class Place(val domain: String, val layer: String)

    private fun place(pkg: String): Place? {
        val segments = pkg.split('.')
        if (SHARED in segments) return null
        val at = segments.indexOfLast { it in LAYERS }
        return if (at < 1) null else Place(segments.subList(0, at).joinToString("."), segments[at])
    }

    /** The production files, or those in [layer]. */
    private fun files(layer: String? = null) =
        scope.files.filter { layer == null || place(it.packagee?.name.orEmpty())?.layer == layer }

    /** Where each of the file's imports of another project package sits, for imports inside a domain's layers. */
    private fun KoFileDeclaration.internalImports(): List<Place> =
        imports.mapNotNull { import ->
            packages.filter { import.name.startsWith("$it.") }.maxByOrNull { it.length }?.let(::place)
        }

    /** Whether the import is jOOQ's: its own API, or a class it generates into the app's `jooq` package. */
    private fun KoImportDeclaration.isJooq() = ".$name.".contains(".jooq.")

    private companion object {
        // jOOQ's generated classes are committed under src/generated, and no rule judges generated code.
        val scope = Konsist.scopeFromProduction().slice { GENERATED !in it.path }
        val packages = scope.files.mapNotNull { it.packagee?.name }.toSet()

        const val DOMAIN = "domain"
        const val COMMAND = "command"
        const val QUERY = "query"
        const val API = "api"
        const val PERSISTENCE = "persistence"
        const val MESSAGING = "messaging"
        const val SHARED = "shared"
        const val GENERATED = "/src/generated/"
        val LAYERS = setOf(DOMAIN, COMMAND, QUERY, API, PERSISTENCE, MESSAGING)

        val BROKERS = listOf(
            "org.springframework.kafka.", "org.springframework.amqp.", "org.springframework.jms.",
            "org.springframework.pulsar.", "org.apache.kafka.", "com.rabbitmq.", "jakarta.jms.", "javax.jms.",
        )
        val FRAMEWORKS = listOf(
            "org.springframework.", "jakarta.persistence.", "javax.persistence.", "org.hibernate.",
            "com.fasterxml.jackson.", "jakarta.servlet.", "javax.servlet.",
        ) + BROKERS

        const val FRAMEWORK_IN_DOMAIN =
            "The domain is plain Kotlin and imports no Spring, persistence (jOOQ's generated classes included), " +
                "Jackson, servlet or broker type. " +
                "Move the framework code to command, query, persistence or messaging, and map to domain types there. " +
                "Mark an event for externalization with jMolecules' @Externalized, or route it from an " +
                "EventExternalizationConfiguration bean in messaging, not Spring Modulith's annotation."
        const val LAYER_IN_DOMAIN =
            "The domain depends on no other layer. Move the rule that needs it into the command handler that " +
                "calls the domain, or the type it needs into the domain."
        const val QUERY_IN_COMMAND =
            "A command reads no read model: writes and reads take separate paths. Load the aggregate through " +
                "persistence and decide on it, so its invariants run."
        const val WRITE_IN_QUERY =
            "A query changes no write model and reads no write-side repository. Build the read model in a " +
                "projection from the domain's events, and read that."
        const val ACROSS_DOMAINS =
            "A domain reaches another only through its published events and read models, never its command, " +
                "api, persistence or messaging. Listen for the other domain's event with an " +
                "@ApplicationModuleListener instead."
        const val BROKER_OUTSIDE_MESSAGING =
            "Within a domain, only messaging imports a broker client: the broker stays at the edge. " +
                "Publish a domain event in the command's transaction, and move the sending to messaging, " +
                "which externalizes it from the registry."
        const val DOMAIN_IN_SHARED =
            "shared depends on no domain. Move the type that needs a domain into that domain, " +
                "or what it needs into shared."
    }
}
