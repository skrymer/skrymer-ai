import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import com.lemonappdev.konsist.api.declaration.KoImportDeclaration
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.fail
import java.util.concurrent.ConcurrentHashMap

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
            file.imports.any { it.isFramework() }
        }
    }

    @Test
    fun `the domain depends on no other layer`() {
        files(DOMAIN).assertFalse(additionalMessage = LAYER_IN_DOMAIN) { file ->
            file.internalImports().any { it.layer != DOMAIN } || file.importsAppWide()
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
                file.imports.any { import -> BROKERS.any { import.target.startsWith(it) } }
            }
    }

    @Test
    fun `the domains depend on each other in one direction only`() {
        val uses = files().flatMap { file ->
            val own = place(file.packagee?.name.orEmpty())?.domain ?: return@flatMap emptyList()
            file.internalImports().map { it.domain }.filter { it != own }.map { own to it }
        }.groupBy({ it.first }, { it.second })
        val cycle = cycleIn(uses)
        if (cycle != null) fail("$DOMAIN_CYCLE ${cycle.joinToString(" -> ")}")
    }

    @Test
    fun `a package outside every domain is framework code`() {
        val outside = files().filter { appWide(it.packagee?.name.orEmpty()) }
        val plain = outside.groupBy { it.packagee?.name.orEmpty() }
            .filterValues { files -> files.all { file -> file.imports.all { it.isPlain() } } }.keys
        outside.assertFalse(additionalMessage = PURE_OUTSIDE_DOMAIN) { it.packagee?.name.orEmpty() in plain }
    }

    @Test
    fun `a domain's code sits in its layers`() {
        files().assertFalse(additionalMessage = OUTSIDE_LAYERS) { file ->
            val pkg = file.packagee?.name.orEmpty()
            place(pkg) == null && inDomain(pkg)
        }
    }

    @Test
    fun `shared depends on no domain`() {
        files().filter { it.packagee?.name.orEmpty().split('.').contains(SHARED) }
            .assertFalse(additionalMessage = DOMAIN_IN_SHARED) { file -> file.internalImports().isNotEmpty() }
    }

    /**
     * Where a package sits: the domain it belongs to and its layer, or null outside every domain's
     * layers, as in `shared` whatever its subpackages. The app's base packages, each holding a
     * `@SpringBootApplication` or `@SpringBootConfiguration` class, are skipped, so a base package such
     * as `com.acme.api` is no layer. A module with neither adds its base package to `bases` by hand.
     */
    private data class Place(val domain: String, val layer: String)

    private fun place(pkg: String): Place? {
        val segments = pkg.split('.')
        if (SHARED in segments) return null
        val from = bases.filter { pkg == it || pkg.startsWith("$it.") }.maxOfOrNull { it.split('.').size } ?: 0
        val at = segments.indexOfLast { it in LAYERS }
        return if (at < from + 1) null else Place(segments.subList(0, at).joinToString("."), segments[at])
    }

    /** The production files, or those in [layer]. */
    private fun files(layer: String? = null) =
        scope.files.filter { layer == null || place(it.packagee?.name.orEmpty())?.layer == layer }

    /** Where each of the file's imports of another project package sits, for imports inside a domain's layers. */
    private fun KoFileDeclaration.internalImports(): List<Place> =
        imports.mapNotNull { it.projectPackage()?.let(::place) }

    /**
     * The project package the import is from, or null for a library's. The longest project package
     * holding it counts. Below a layer's package, a subpackage no file here declares is the project's,
     * such as a class generated or written in Java into it; elsewhere it is a library's under the
     * app's namespace.
     */
    private fun KoImportDeclaration.projectPackage(): String? =
        owners.getOrPut(target) {
            packages.filter { target.startsWith("$it.") }.maxByOrNull { it.length }?.takeUnless { pkg ->
                val rest = target.removePrefix("$pkg.").split('.')
                place(pkg) == null && rest.size > 1 && rest.first().first().isLowerCase()
            }.orEmpty()
        }.ifEmpty { null }

    /** The import's name, a wildcard's as its package and a dot, so a prefix such as `jakarta.persistence.` matches. */
    private val KoImportDeclaration.target get() = if (isWildcard) "$name." else name

    /** A cycle in [uses], each domain to the domains it imports, as the domains along it back to the first, or null. */
    private fun cycleIn(uses: Map<String, List<String>>): List<String>? {
        val done = mutableSetOf<String>()
        fun visit(domain: String, path: List<String>): List<String>? {
            if (domain in path) return path.dropWhile { it != domain } + domain
            if (!done.add(domain)) return null
            return uses[domain].orEmpty().firstNotNullOfOrNull { visit(it, path + domain) }
        }
        return uses.keys.firstNotNullOfOrNull { visit(it, emptyList()) }
    }

    /** The domains, each a package holding a layer. */
    private val domains by lazy { packages.mapNotNull { place(it)?.domain }.toSet() }

    /** Whether [pkg] is in a domain, its root and own subpackages included, and not in `shared`. */
    private fun inDomain(pkg: String) =
        SHARED !in pkg.split('.') && domains.any { pkg == it || pkg.startsWith("$it.") }

    /** Whether [pkg] is app-wide: in no domain and not `shared`. */
    private fun appWide(pkg: String) = SHARED !in pkg.split('.') && !inDomain(pkg)

    /** Whether the file imports a project package that is app-wide. */
    private fun KoFileDeclaration.importsAppWide() = imports.any { it.projectPackage()?.let(::appWide) == true }

    /** Whether the import is plain Kotlin: Kotlin's, kotlinx's or the JDK's own, JDBC aside, or the project's. */
    private fun KoImportDeclaration.isPlain() =
        (PLAIN.any { target.startsWith(it) } && !target.startsWith("java.sql.")) || projectPackage() != null

    /** Whether the import is a framework's, jOOQ's included. */
    private fun KoImportDeclaration.isFramework() = isJooq() || FRAMEWORKS.any { target.startsWith(it) }

    /** Whether the import is jOOQ's: its own API, or a class it generates into the app's `jooq` package. */
    private fun KoImportDeclaration.isJooq() = ".$name.".contains(".jooq.")

    private companion object {
        // jOOQ's generated classes are committed under src/generated, and no rule judges generated code.
        val scope = Konsist.scopeFromProduction().slice { GENERATED !in it.path }
        val packages = scope.files.mapNotNull { it.packagee?.name }.toSet()
        // Declared first: a companion's vals are set in order.
        val BOOT_CLASSES = setOf("SpringBootApplication", "SpringBootConfiguration")
        val bases = scope.files
            .filter { file -> file.classes().any { cls -> cls.annotations.any { it.name in BOOT_CLASSES } } }
            .mapNotNull { it.packagee?.name }.toSet()
        val owners = ConcurrentHashMap<String, String>()

        const val DOMAIN = "domain"
        const val COMMAND = "command"
        const val QUERY = "query"
        const val API = "api"
        const val PERSISTENCE = "persistence"
        const val MESSAGING = "messaging"
        const val SHARED = "shared"
        val PLAIN = listOf("kotlin.", "kotlinx.", "java.", "javax.crypto.", "javax.security.")
        const val GENERATED = "/src/generated/"
        val LAYERS = setOf(DOMAIN, COMMAND, QUERY, API, PERSISTENCE, MESSAGING)

        val BROKERS = listOf(
            "org.springframework.kafka.", "org.springframework.amqp.", "org.springframework.jms.",
            "org.springframework.pulsar.", "org.apache.kafka.", "com.rabbitmq.", "jakarta.jms.", "javax.jms.",
        )
        val FRAMEWORKS = listOf(
            "org.springframework.", "jakarta.persistence.", "javax.persistence.", "org.hibernate.",
            "com.fasterxml.jackson.", "tools.jackson.", "jakarta.servlet.", "javax.servlet.", "java.sql.", "javax.sql.",
        ) + BROKERS

        const val FRAMEWORK_IN_DOMAIN =
            "The domain is plain Kotlin and imports no Spring, persistence (jOOQ's generated classes included), " +
                "Jackson, JDBC, servlet or broker type. " +
                "Move the framework code to command, query, persistence or messaging, and map to domain types there. " +
                "Mark an event for externalization with jMolecules' @Externalized, or route it from an " +
                "EventExternalizationConfiguration bean in messaging, not Spring Modulith's annotation."
        const val LAYER_IN_DOMAIN =
            "The domain depends on no other layer, nor app-wide code outside every domain. " +
                "Move the rule that needs it into the command handler that " +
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
        const val DOMAIN_CYCLE =
            "Two domains depend on each other, directly or through others, so neither can change alone. " +
                "Move the events or read models both need into shared. The cycle:"
        const val PURE_OUTSIDE_DOMAIN =
            "A package outside every domain is app-wide wiring on a framework or library, such as configuration " +
                "or security. Plain Kotlin there escapes the domain's rules. Move it into a domain's domain package, " +
                "or into shared when several domains use it."
        const val OUTSIDE_LAYERS =
            "A domain's code sits in one of its layers: domain, command, query, api, persistence or messaging. " +
                "Move it into the layer whose rules fit it. App-wide code names no package after a layer " +
                "(config.jooq, not config.persistence), or its parent is taken for a domain."
        const val DOMAIN_IN_SHARED =
            "shared depends on no domain. Move the type that needs a domain into that domain, " +
                "or what it needs into shared."
    }
}
