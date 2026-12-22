import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import com.lemonappdev.konsist.api.declaration.KoImportDeclaration
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.fail
import java.util.concurrent.ConcurrentHashMap

/**
 * The project's recorded architecture, as tests: layered per domain (see the architecture ADR).
 * Each domain is a package holding `web`, `service` and `persistence`, and `shared` holds what
 * every domain uses. A failure is fixed in the code, or by amending the architecture ADR and this
 * test with it; never by weakening a rule to pass.
 */
class ArchitectureTest {
    @Test
    fun `persistence depends on neither service nor web`() {
        files(PERSISTENCE).assertFalse(additionalMessage = UP_FROM_PERSISTENCE) { file ->
            file.internalImports().any { it.layer == SERVICE || it.layer == WEB }
        }
    }

    @Test
    fun `a service depends on no web`() {
        files(SERVICE).assertFalse(additionalMessage = WEB_IN_SERVICE) { file ->
            file.internalImports().any { it.layer == WEB }
        }
    }

    @Test
    fun `web never reaches persistence`() {
        files(WEB).assertFalse(additionalMessage = PERSISTENCE_IN_WEB) { file ->
            file.internalImports().any { it.layer == PERSISTENCE } || file.imports.any { it.isJooq() }
        }
    }

    @Test
    fun `a domain reaches another only through its service`() {
        files().assertFalse(additionalMessage = ACROSS_DOMAINS) { file ->
            val own = place(file.packagee?.name.orEmpty())?.domain
            own != null && file.internalImports().any { it.domain != own && it.layer != SERVICE }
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

        const val WEB = "web"
        const val SERVICE = "service"
        const val PERSISTENCE = "persistence"
        const val SHARED = "shared"
        const val GENERATED = "/src/generated/"
        val LAYERS = setOf(WEB, SERVICE, PERSISTENCE)

        const val UP_FROM_PERSISTENCE =
            "Persistence depends on neither service nor web: dependencies point down. Move the logic that needs " +
                "them into the service, which calls the repository."
        const val WEB_IN_SERVICE =
            "A service depends on no web code. Take HTTP types and DTOs in web, and pass the service plain values " +
                "or entities."
        const val PERSISTENCE_IN_WEB =
            "web never reaches persistence, jOOQ's generated tables and records included. Call the service, " +
                "and map what it returns to a DTO, never an entity or a record."
        const val ACROSS_DOMAINS =
            "A domain reaches another only through its service, never its web or persistence. Call the other " +
                "domain's service instead."
        const val DOMAIN_CYCLE =
            "Two domains depend on each other, directly or through others, so neither can change alone. " +
                "Move what both need into shared, or have one listen for the other's event instead of calling it. " +
                "The cycle:"
        const val OUTSIDE_LAYERS =
            "A domain's code sits in one of its layers: web, service or persistence. " +
                "Move it into the layer whose rules fit it. App-wide code names no package after a layer " +
                "(config.jooq, not config.persistence), or its parent is taken for a domain."
        const val DOMAIN_IN_SHARED =
            "shared depends on no domain. Move the type that needs a domain into that domain, " +
                "or what it needs into shared."
    }
}
