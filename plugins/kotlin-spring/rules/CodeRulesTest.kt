import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.declaration.KoAnnotationDeclaration
import com.lemonappdev.konsist.api.declaration.KoClassDeclaration
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import com.lemonappdev.konsist.api.declaration.KoFunctionDeclaration
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.fail

/**
 * The backend's coding rules, as tests: how a test makes and isolates its data, how code reaches
 * the database and, in a desktop app, how the local API stays guarded. A failure is fixed in the
 * code; never by weakening a rule. `/core:setup` writes this file once, and it is the project's from then on.
 */
class CodeRulesTest {
    /**
     * Files written before this test, by their path from the root, such as
     * `src/test/kotlin/com/acme/shop/OrderTest.kt`: no rule judges them. The list only shrinks: fix a
     * file and take it off, and never add a new one.
     */
    private val older = setOf<String>()

    @Test
    fun `a test's data is the same on every run`() =
        refuse(RANDOM_DATA, tests) { file ->
            RANDOM.containsMatchIn(file.code()) || file.importsAny(FAKERS)
        }

    @Test
    fun `no test runs in a transaction of its own`() =
        refuse(TEST_TRANSACTION, tests) { file -> file.classes(includeNested = true).any { it.rollsBack() } }

    @Test
    fun `no test resets its data with Spring's test annotations`() =
        refuse(DATA_RESET, tests) { file -> file.importsAny(RESETS) }

    @Test
    fun `the database is reached through jOOQ's generated classes`() {
        assumeTrue(onClasspath("org.jooq.DSLContext"), "the build has no jOOQ")
        refuse(SQL_STRING, production + tests) { file ->
            file.importsAny(OTHER_DATABASE_ACCESS) || file.runsSqlStrings()
        }
    }

    @Test
    fun `only a migration changes the schema`() =
        refuse(RUNTIME_SCHEMA, production) { file ->
            val code = file.code()
            DDL_STRING.containsMatchIn(code) || file.importsAny(listOf("org.jooq.")) && DDL_CALL.containsMatchIn(code)
        }

    @Test
    fun `a desktop app runs PostgreSQL's tools in its database and backup packages alone`() {
        assumeTrue(desktop, NOT_DESKTOP)
        refuse(POSTGRES_TOOL, production + tests) { file -> TOOL.containsMatchIn(file.code()) }
    }

    @Test
    fun `nothing loosens a desktop app's local API`() {
        assumeTrue(desktop, NOT_DESKTOP)
        refuse(LOOSENED_GUARDS, production + tests, shell = true) { file ->
            file.importsAny(LOOSENERS) || FILTERS_OFF.containsMatchIn(file.code())
        }
    }

    /**
     * Fails with [message], naming each of [files] that [breaks] the rule: those in the wizard's own
     * packages only when [shell].
     */
    private fun refuse(
        message: String,
        files: List<KoFileDeclaration>,
        shell: Boolean = false,
        breaks: (KoFileDeclaration) -> Boolean,
    ) {
        val broken = files
            .filter { file -> older.none { file.path.endsWith("/$it") } && (shell || !file.isShells()) }
            .filter(breaks)
        if (broken.isNotEmpty()) fail((listOf(message, "In:") + broken.map { "  ${it.path}" }).joinToString("\n"))
    }

    /**
     * Whether the file is in a package the wizard wrote for a desktop app, whose code starts and dumps
     * the database itself, and whose tests need a new data folder or session each run.
     */
    private fun KoFileDeclaration.isShells() =
        desktop && SHELL_PACKAGES.any { shell -> bases.any { packagee?.name == "$it.$shell" } }

    /** The file's text without its comments, so a rule never reads prose. */
    private fun KoFileDeclaration.code() =
        STRING_OR_COMMENT.replace(text) { match -> if (match.value.startsWith("/")) " " else match.value }

    /** Whether an import, a wildcard's as its package and a dot, starts with one of [prefixes]. */
    private fun KoFileDeclaration.importsAny(prefixes: Collection<String>) =
        imports.any { import ->
            val name = if (import.isWildcard) "${import.name}." else import.name
            prefixes.any { name.startsWith(it) || import.isWildcard && it.startsWith(name) }
        }

    /** Whether the class is a test, or a base or an annotation for one, whose work Spring rolls back. */
    private fun KoClassDeclaration.rollsBack(): Boolean {
        val tests = functions(includeNested = false).filter { it.isTest() }
        val own = transaction(annotations)
        val slice = annotations.any { it.name in SLICES }
        val isTest = slice || tests.isNotEmpty() || annotations.any { it.name in SPRING_TESTS }
        return isTest && (if (own == null) slice else !own.commits()) ||
            tests.any { transaction(it.annotations)?.commits() == false }
    }

    private fun KoFunctionDeclaration.isTest() = annotations.any { it.name in TESTS }

    private fun transaction(annotations: List<KoAnnotationDeclaration>) =
        annotations.firstOrNull { it.name == "Transactional" }

    /** Whether the annotation opens no transaction around the test, so what the test calls commits. */
    private fun KoAnnotationDeclaration.commits() = "NOT_SUPPORTED" in text || "NEVER" in text

    /** Whether the file runs a statement written as a string, or one of jOOQ's plain-SQL parts that binds no `{0}`. */
    private fun KoFileDeclaration.runsSqlStrings(): Boolean {
        val code = code()
        val calls = PLAIN_SQL.findAll(code).filter { "{0}" !in it.value }
        return STATEMENT.containsMatchIn(code) ||
            calls.any { it.value.startsWith("DSL.") || importsAny(listOf("org.jooq.impl.DSL.")) }
    }

    private fun onClasspath(name: String) =
        runCatching { Class.forName(name, false, javaClass.classLoader) }.isSuccess

    private companion object {
        const val GENERATED = "/src/generated/"

        // No rule judges generated code, this file, which names what it refuses, or the migrations' own
        // tests, which run Flyway on a schema no class is generated for. Setup takes a test naming Flyway's
        // whole package for the migration test, so this names its start.
        val production = Konsist.scopeFromProduction().files.filter { GENERATED !in it.path }
        val tests = Konsist.scopeFromTest().files.filter { file ->
            GENERATED !in file.path && file.name != "CodeRulesTest" &&
                file.imports.none { it.name.startsWith("org.flyway") }
        }

        val BOOT_CLASSES = setOf("SpringBootApplication", "SpringBootConfiguration")
        val bases = production
            .filter { file -> file.classes().any { cls -> cls.annotations.any { it.name in BOOT_CLASSES } } }
            .mapNotNull { it.packagee?.name }

        /** The packages the wizard writes for a desktop app, beside the application class. */
        val SHELL_PACKAGES = setOf("localapi", "backup", "database")
        val desktop = production.any { file -> bases.any { file.packagee?.name == "$it.localapi" } }
        const val NOT_DESKTOP = "not a desktop app: it has no localapi package"

        /** A string, raw or not, or a comment: matching strings first keeps a `//` inside one. */
        val STRING_OR_COMMENT = Regex(
            """"{3}[\s\S]*?"{3}|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)+'|//[^\n]*|/\*[\s\S]*?\*/""",
        )

        /** A new value on each run; a `Random` with a literal seed gives the same ones. */
        val RANDOM = Regex(
            """\b(?:UUID\.randomUUID\(|Uuid\.random\(|Random\.next|Random\(\)|ThreadLocalRandom\b|Math\.random\()""",
        )
        val FAKERS = listOf("org.instancio.", "io.github.serpro69.kfaker.", "net.datafaker.", "com.github.javafaker.")

        val TESTS = setOf("Test", "ParameterizedTest", "RepeatedTest", "TestFactory", "TestTemplate")
        val SPRING_TESTS = setOf("SpringBootTest", "WebMvcTest", "SpringJUnitConfig", "ContextConfiguration")
        val SLICES = setOf("JooqTest", "JdbcTest", "DataJpaTest", "DataJdbcTest")
        val RESETS = listOf(
            "org.springframework.test.annotation.DirtiesContext",
            "org.springframework.test.annotation.Rollback",
            "org.springframework.test.annotation.Commit",
            "org.springframework.test.context.jdbc.Sql",
            "org.springframework.test.context.transaction.TestTransaction",
        )

        val OTHER_DATABASE_ACCESS = listOf(
            "org.springframework.jdbc.core.",
            "org.springframework.data.jpa.",
            "org.springframework.data.jdbc.",
            "jakarta.persistence.",
        )
        val STATEMENT = Regex(
            """\.(?:fetch\w*|execute\w*|query|resultQuery|prepareStatement)\(\s*"{1,3}\s*""" +
                """(?:select|insert\s+into|update|delete\s+from|merge\s+into|with)\s""",
            RegexOption.IGNORE_CASE,
        )
        val PLAIN_SQL = Regex("""\b(?<!\.)(?:DSL\.)?(?:table|field|condition)\(\s*"[^\n]*""")

        val DDL_STRING = Regex(
            """"\s*(?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:unique\s+)?""" +
                """(?:table|view|index|trigger|function)\s""",
            RegexOption.IGNORE_CASE,
        )
        val DDL_CALL = Regex(
            """\.(?:create|alter|drop)(?:Table|View|(?:Unique)?Index|Trigger|Function)""" +
                """(?:If(?:Not)?Exists)?\(""",
        )

        val TOOL = Regex(""""(?:[^"\n]*/)?(?:pg_dump|pg_dumpall|pg_restore|pg_ctl|psql|initdb)[" ]""")
        val LOOSENERS = listOf(
            "org.springframework.security.test.context.support.With",
            "org.springframework.web.bind.annotation.CrossOrigin",
            "org.springframework.web.cors.",
            "org.springframework.web.servlet.config.annotation.CorsRegistry",
        )
        val FILTERS_OFF = Regex("""\baddFilters\s*=\s*false\b""")

        const val RANDOM_DATA =
            "A test's values are the same on every run: one that changes makes a failure, or a mutant, come and go. " +
                "Give the fixture a fixed default, take a unique key from the fixtures file's prefix and counter, " +
                "seed a Random with a literal, and use @TempDir for a folder."
        const val TEST_TRANSACTION =
            "No test runs in a transaction of its own: it hides a missing @Transactional and after-commit work, " +
                "as production commits. Remove @Transactional and let the work commit, on keys only this test uses. " +
                "@JooqTest, @JdbcTest and @DataJpaTest roll back unless they also have " +
                "@Transactional(propagation = Propagation.NOT_SUPPORTED); or use @SpringBootTest."
        const val DATA_RESET =
            "A test is kept apart by its keys, never by a rollback, a new context or a shared SQL script. " +
                "Remove @Rollback, @Commit, @DirtiesContext, @Sql or TestTransaction: create the rows the test needs " +
                "in its Given, from the fixtures' factories, and assert on those rows alone."
        const val SQL_STRING =
            "SQL is written with jOOQ's DSL on the generated tables, so a wrong column fails to compile: not as a " +
                "string, through JdbcClient, JdbcTemplate or DSL.table with a string, nor with JPA. Use the " +
                "generated table and its fields; DSL.table(DSL.name(…)) where no class is generated; and for SQL " +
                "the DSL lacks, a template binding them as {0} and {1}, as jOOQ's DSL.condition takes."
        const val RUNTIME_SCHEMA =
            "Only a Flyway migration changes the schema: code that creates or alters a table at run time leaves " +
                "databases that differ, and jOOQ generates no class for it. Add a migration instead."
        const val POSTGRES_TOOL =
            "PostgreSQL's own tools run only in the database and backup packages, which use the binaries the app " +
                "ships, watch them and stop them with it. Call the backup package's Backups, or the database package."
        const val LOOSENED_GUARDS =
            "Nothing loosens the local API's guards, as any web page or program on the machine could then call it. " +
                "Remove the CORS setting, @WithMockUser or addFilters = false: the UI reaches the API through the " +
                "shell, and a test sends its request .with(localCaller())."
    }
}
