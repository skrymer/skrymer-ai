import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.declaration.KoAnnotationDeclaration
import com.lemonappdev.konsist.api.declaration.KoClassDeclaration
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import com.lemonappdev.konsist.api.declaration.KoFunctionDeclaration
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.fail

/**
 * The backend's coding rules, as tests: what a test marks and asserts, how it makes and isolates its
 * data, how code reaches the database and, in a desktop app, how the local API stays guarded. A
 * failure is fixed in the code; never by weakening a rule. `/core:setup` writes this file once, and
 * it is the project's from then on.
 */
class CodeRulesTest {
    /**
     * Files written before this test, by their path from the root, such as
     * `src/test/kotlin/com/acme/shop/OrderTest.kt`: no rule judges them. List those that break a
     * rule on the day this test is added; from then on the list only shrinks, as each is fixed.
     */
    private val older = setOf<String>()

    /** The same for the marker rule alone, so a test listed for its markers still meets every other rule. */
    private val olderUnmarked = setOf<String>()

    @Test
    fun `a test's data is the same on every run`() =
        refuse(RANDOM_DATA, tests - migrationTests) { file ->
            RANDOM.containsMatchIn(file.code()) || file.importsAny(FAKERS)
        }

    @Test
    fun `no test runs in a transaction of its own`() =
        refuse(TEST_TRANSACTION, tests - migrationTests) { file ->
            file.classes(includeNested = true).any { it.rollsBack() }
        }

    @Test
    fun `no test resets its data with Spring's test annotations`() =
        refuse(DATA_RESET, tests) { file -> file.importsAny(RESETS) }

    @Test
    fun `every test says what it does and what must follow`() =
        refuse(UNMARKED, tests - ruleTests, before = older + olderUnmarked) { file ->
            file.tests().mapNotNull { it.steps() }.any { steps ->
                val comments = commentsIn(steps)
                comments.any(BARE_MARKER::matches) || MARKERS.any { marker -> comments.none { marker in it } }
            }
        }

    @Test
    fun `every test asserts something`() =
        refuse(ASSERTS_NOTHING, tests) { file ->
            val startsSpring = file.classes(includeNested = true).any { cls ->
                cls.annotations.any { it.name in SPRING_TESTS + SLICES }
            }
            file.tests().any { test ->
                val body = test.body()
                // An empty test of a Spring context checks that it starts.
                if (EMPTY.matches(body)) !startsSpring else !file.asserts(body)
            }
        }

    @Test
    fun `no test sleeps`() =
        refuse(SLEEP, tests) { file ->
            val code = STRING.replace(file.code(), "")
            val imported = file.importsAny(listOf("java.lang.Thread.sleep"))
            SLEEPS.containsMatchIn(code) || imported && UNQUALIFIED_SLEEP.containsMatchIn(code) ||
                file.functions(includeNested = true, includeLocal = false).any { it.delaysForReal() }
        }

    @Test
    fun `the database is reached through jOOQ's generated classes`() {
        assumeTrue(jooq, "the build has no jOOQ")
        refuse(SQL_STRING, production + tests - migrationTests) { file ->
            file.importsAny(OTHER_DATABASE_ACCESS) || file.spellsSql()
        }
    }

    @Test
    fun `only a migration changes the schema`() =
        refuse(RUNTIME_SCHEMA, production) { file ->
            file.importsAny(DATABASE_APIS) && listOf(DDL_STRING, DDL_CALL).any { it.containsMatchIn(file.code()) }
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
            val code = STRING.replace(file.code(), "").replace(ERROR_PAGE, "")
            file.importsAny(LOOSENERS) || OPENED.containsMatchIn(code)
        }
    }

    /**
     * Fails with [message], naming each of [files] that [breaks] the rule: those in the wizard's own
     * packages only when [shell], and those of [before] not at all.
     */
    private fun refuse(
        message: String,
        files: List<KoFileDeclaration>,
        shell: Boolean = false,
        before: Set<String> = older,
        breaks: (KoFileDeclaration) -> Boolean,
    ) {
        val broken = files
            .filter { file -> before.none { file.path.endsWith("/$it") } && (shell || !file.isShells()) }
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

    /**
     * Whether the file imports one of [names]: a package, ending in a dot, with all below it, or a class,
     * which a wildcard import of its package brings only when the code names it.
     */
    private fun KoFileDeclaration.importsAny(names: Collection<String>) =
        names.any { wanted ->
            val pkg = wanted.substringBeforeLast('.')
            imports.any { import ->
                when {
                    wanted.endsWith(".") -> "${import.name}.".startsWith(wanted)
                    import.isWildcard -> import.name == pkg && names(wanted.substringAfterLast('.'))
                    else -> import.name == wanted
                }
            }
        }

    private fun KoFileDeclaration.names(simple: String) = Regex("""\b$simple\b""").containsMatchIn(code())

    /**
     * Whether the class is a test, or an abstract base or an annotation for one, whose work Spring rolls
     * back. A subclass inherits its base's annotation.
     */
    private fun KoClassDeclaration.rollsBack(): Boolean {
        val tests = functions(includeNested = false).filter { it.isTest() }
        val own = transaction(annotations)
        val slice = annotations.any { it.name in SLICES }
        val isTest = slice || hasAbstractModifier || tests.isNotEmpty() || annotations.any { it.name in SPRING_TESTS }
        return isTest && (if (own == null) slice else !own.commits()) ||
            tests.any { transaction(it.annotations)?.commits() == false }
    }

    private fun KoFileDeclaration.tests() =
        functions(includeNested = true, includeLocal = false).filter { it.isTest() }

    private fun commentsIn(code: String) =
        STRING_OR_COMMENT.findAll(code).map { it.value }.filter { it.startsWith("/") }.toList()

    /** The test's steps, comments and all, or null for one without any: an empty body, or one expression. */
    private fun KoFunctionDeclaration.steps(): String? {
        val code = body()
        val hasSteps = code.startsWith("{") || COROUTINE_BODY.containsMatchIn(code)
        return if (hasSteps && !EMPTY.matches(code)) text.drop(bodyStart()) else null
    }

    /** Whether a coroutine waits out a `delay`: in `runBlocking` it does, while `runTest` skips it. */
    private fun KoFunctionDeclaration.delaysForReal() =
        body().let { "runBlocking" in it && DELAY.containsMatchIn(it) }

    private fun KoFunctionDeclaration.isTest() = annotations.any { it.name in TESTS }

    private fun transaction(annotations: List<KoAnnotationDeclaration>) =
        annotations.firstOrNull { it.name == "Transactional" }

    /** Whether the annotation opens no transaction around the test, so what the test calls commits. */
    private fun KoAnnotationDeclaration.commits() = "NOT_SUPPORTED" in text || "NEVER" in text

    /**
     * Whether a file on a database API spells SQL in a string, but for a jOOQ template binding what it
     * names as `{0}`.
     */
    private fun KoFileDeclaration.spellsSql(): Boolean {
        if (!importsAny(DATABASE_APIS)) return false
        val code = code()
        return STRING.findAll(code).any { SQL.containsMatchIn(it.value) && "{0}" !in it.value } ||
            PLAIN_SQL.findAll(code).any { "{0}" !in it.value }
    }

    private companion object {
        const val GENERATED = "/src/generated/"

        /** What every test marks; one with nothing to arrange has no Given. */
        val MARKERS = listOf("When", "Then")

        // No rule judges generated code, or this file, which names what it refuses.
        val production = Konsist.scopeFromProduction().files.filter { GENERATED !in it.path }
        val tests = Konsist.scopeFromTest().files.filter { GENERATED !in it.path && it.name != "CodeRulesTest" }

        // The migrations' own tests run Flyway, on a database they name and a schema no class is generated
        // for, and write no rows. Setup takes a test naming Flyway's whole package for one, so this doesn't.
        val migrationTests = tests.filter { file -> file.imports.any { it.name.startsWith("org.flyway") } }.toSet()

        val RULE_LIBRARIES = listOf("com.lemonappdev.konsist.", "com.tngtech.archunit.")

        // A rule of the architecture or of this file is one statement about the code: it has nothing to do first.
        val ruleTests = tests.filter { file ->
            file.imports.any { import -> RULE_LIBRARIES.any { import.name.startsWith(it) } }
        }.toSet()

        /** Whether the build has jOOQ, here or in the module whose code imports it. */
        val jooq = runCatching { Class.forName("org.jooq.DSLContext") }.isSuccess ||
            (production + tests).any { file -> file.imports.any { it.name.startsWith("org.jooq.") } }

        val BOOT_CLASSES = setOf("SpringBootApplication", "SpringBootConfiguration")
        val bases = production
            .filter { file -> file.classes().any { cls -> cls.annotations.any { it.name in BOOT_CLASSES } } }
            .mapNotNull { it.packagee?.name }

        /** The packages the wizard writes for a desktop app, beside the application class. */
        val SHELL_PACKAGES = setOf("localapi", "backup", "database")
        val desktop = production.any { file -> bases.any { file.packagee?.name == "$it.localapi" } }
        const val NOT_DESKTOP = "not a desktop app: it has no localapi package"

        /** A string, raw or not. Possessive, so a long one can't overflow the stack. */
        const val LITERAL = """(?:"{3}[\s\S]*?"{3}|"[^"\\\n]*+(?:\\.[^"\\\n]*+)*+")"""
        val STRING = Regex(LITERAL)

        /** A string, a character or a comment: matching strings first keeps a `//` inside one. */
        val STRING_OR_COMMENT = Regex("""$LITERAL|'(?:[^'\\\n]|\\.)[^'\n]{0,8}'|//[^\n]*+|/\*[\s\S]*?\*/""")

        /** A marker that describes nothing: `// When`, or `// When / Then`. */
        val BARE_MARKER = Regex(
            """/[/*]\W*(?:given|when|then)(?:\W+(?:and\W+)?(?:given|when|then))*\W*""",
            RegexOption.IGNORE_CASE,
        )
        val COROUTINE_BODY =
            Regex(
                """^=\s*(?:runTest|runBlocking|testApplication)\b(?:<[^>]*>)?\s*""" +
                    """(?:\((?:[^()]|\([^()]*\))*\))?\s*\{""",
            )

        /** A body with no code: what is left of it once its comments are gone. */
        val EMPTY = Regex("""[\s{}]*""")

        /** A call that can fail the test: an assertion library's, a mock's or an HTTP test client's. */
        val ASSERTION = Regex(
            """(?:\b|::)assert\w+|::expect\w+|(?<![.\w])(?:expect(?!ed)\w*|fail|check(?:NotNull|All)?|""" +
                """(?:Mockito\.|Approvals\.)?(?:co)?[vV]erify(?:All|Order|Sequence|Count|NoInteractions|""" +
                """NoMoreInteractions)?|confirmVerified|(?:BDD\w+\.)?then(?:Throw\w*|Code)?)""" +
                """\s*(?:<[^>\n]*>)?\s*[({]|""" +
                """\.(?:andExpect\w*|expect(?:Status|Header|Cookie|Body\w*|Next\w*|Error\w*|Complete|All))\s*""" +
                """(?:<[^>\n]*>)?\s*[({]|\bshould(?:[A-Z]\w*)?\b""",
        )

        /** What asserts only in a file on the library it belongs to, since other code has methods by these names. */
        val LIBRARY_ASSERTIONS = mapOf(
            "org.awaitility." to Regex("""\.until\w*\s*[({]"""),
            "io.restassured." to Regex("""\.(?:then\(\)|Then\s*\{|statusCode\()"""),
            "com.tngtech.archunit." to Regex("""\.check\("""),
            "org.springframework.modulith." to Regex("""\.verify\("""),
            "reactor.test." to Regex("""\.verify\w*\("""),
        )
        val CALL = Regex("""(\.\s*)?\b(\w+)\s*(?:<[^>\n]*>)?\s*[({]|::(\w+)""")
        val SLEEPS = Regex("""\b(?:Thread|(?:NANO|MICRO|MILLI)?SECONDS|MINUTES|HOURS|DAYS)\.sleep\(""")
        val UNQUALIFIED_SLEEP = Regex("""(?<![.\w])sleep\(""")
        val DELAY = Regex("""(?<![.\w])(?:kotlinx\.coroutines\.)?delay\(""")

        fun KoFileDeclaration.asserts(code: String) = assertsItself(code) || callsAny(code, assertingHelpers)

        /** Whether [code], of this file, calls an assertion library, and not only a helper that does. */
        fun KoFileDeclaration.assertsItself(code: String) =
            ASSERTION.containsMatchIn(code) ||
                LIBRARY_ASSERTIONS.any { (library, call) ->
                    call.containsMatchIn(code) && imports.any { it.name.startsWith(library) }
                }

        /**
         * Whether [code] calls one of [helpers]. A call on another object counts only by a name no production
         * function has, so a helper called `save` doesn't stand for the repository's.
         */
        fun callsAny(code: String, helpers: Set<String>) = CALL.findAll(code).any { call ->
            val (receiver, called, reference) = call.destructured
            val name = called.ifEmpty { reference }
            name in helpers && (receiver.isEmpty() || name !in productionNames)
        }
        val productionNames: Set<String> by lazy {
            production.flatMap { it.functions(includeNested = true, includeLocal = false) }.map { it.name }.toSet()
        }

        /** [text] with each string, comment and name in backticks blanked, at the same length. */
        fun blanked(text: String): String {
            val code = STRING_OR_COMMENT.replace(text) { " ".repeat(it.value.length) }
            return QUOTED_NAME.replace(code) { "_".repeat(it.value.length) }
        }
        val QUOTED_NAME = Regex("`[^`\\n]*`")

        /** Where the function's body starts in its text, at its `{` or `=`: past its annotations and parameters. */
        fun KoFunctionDeclaration.bodyStart(): Int {
            val code = blanked(text)
            var at = code.indexOf('(', Regex("""\bfun\b""").find(code)?.range?.first ?: 0).coerceAtLeast(0)
            var depth = 0
            do {
                if (code[at] == '(') depth++ else if (code[at] == ')') depth--
                at++
            } while (depth > 0 && at < code.length)
            return code.indexOfAny(charArrayOf('{', '='), at).let { if (it < 0) code.length else it }
        }

        /** The function's body as code alone. */
        fun KoFunctionDeclaration.body() = blanked(text).drop(bodyStart())

        /** The test sources' own functions that assert, themselves or through another of them, by name. */
        val assertingHelpers: Set<String> by lazy {
            val functions = tests.associateWith { it.functions(includeNested = true, includeLocal = false) }
            val direct = functions
                .flatMap { (file, own) -> own.filter { file.assertsItself(it.body()) } }
                .map { it.name }.toSet()
            val helpers = functions.values.flatten().map { it.name to it.body() }
            generateSequence(direct) { asserting ->
                (asserting + helpers.filter { (_, body) -> callsAny(body, asserting) }.map { it.first })
                    .takeIf { it.size > asserting.size }
            }.last()
        }

        /** A new value on each run; a `Random` seeded with a literal or a constant gives the same ones. */
        val RANDOM = Regex(
            """\b(?:UUID\.randomUUID\(|Uuid\.random\(|Random\.(?:next|Default\b)|ThreadLocalRandom\b|""" +
                """SecureRandom\(|Math\.random\(|Random\((?!\s*(?:-?\d\w*|[A-Z][A-Z\d_]*)\s*\)))|""" +
                """\.(?:random|shuffled)\(\)""",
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
            "org.springframework.test.context.jdbc.SqlGroup",
            "org.springframework.test.context.transaction.TestTransaction",
        )

        val OTHER_DATABASE_ACCESS = listOf(
            "org.springframework.jdbc.core.",
            "org.springframework.data.jpa.",
            "org.springframework.data.jdbc.",
            "org.springframework.data.relational.",
            "org.springframework.data.repository.",
            "jakarta.persistence.",
            "org.hibernate.Session",
            "org.hibernate.SessionFactory",
            "org.hibernate.annotations.",
        )

        /** What runs SQL: only a file importing one is read for it, so plain English elsewhere is no statement. */
        val DATABASE_APIS = listOf("org.jooq.", "java.sql.", "javax.sql.", "org.springframework.jdbc.")
        val SQL = Regex(
            """^"+\s*(?:select\s[\s\S]*\sfrom\s|insert\s+into\s|update\s+\S+\s+set\s|delete\s+from\s|""" +
                """merge\s+into\s|with\s+\w+\s+as\s*\()""",
            RegexOption.IGNORE_CASE,
        )

        /** jOOQ's methods that take a string as SQL, with the whole string, joined by `+` too. */
        val PLAIN_SQL = Regex(
            """(?:\b(?<!\.)(?:DSL\.)?(?:table|field|condition|sql)|""" +
                """\.(?:from|join|where|and|or|having|groupBy|orderBy))""" +
                """\(\s*$LITERAL(?:\s*\+\s*$LITERAL)*""",
        )

        val DDL_STRING = Regex(
            """"\s*(?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:unique\s+|materialized\s+)?""" +
                """(?:table|view|index|trigger|function|sequence|schema|type|domain)\s""",
            RegexOption.IGNORE_CASE,
        )
        val DDL_CALL = Regex(
            """\.(?:create|alter|drop)(?:Table|(?:Materialized)?View|(?:Unique)?Index|Trigger|Function|""" +
                """Sequence|Schema|Type|Domain)(?:If(?:Not)?Exists)?\(""",
        )

        val TOOL = Regex(""""(?:[^"\n]*/)?(?:pg_dump|pg_dumpall|pg_restore|pg_ctl|psql|initdb)[" ]""")
        val LOOSENERS = listOf(
            "org.springframework.security.test.context.support.WithMockUser",
            "org.springframework.security.test.context.support.WithUserDetails",
            "org.springframework.security.test.context.support.WithSecurityContext",
            "org.springframework.web.bind.annotation.CrossOrigin",
            "org.springframework.web.cors.",
            "org.springframework.web.servlet.config.annotation.CorsRegistry",
        )

        /** The one path open to all: the error page of a request already refused. */
        const val ERROR_PAGE = "authorize(DispatcherTypeRequestMatcher(DispatcherType.ERROR), permitAll)"
        val OPENED = Regex("""\baddFilters\s*=\s*false\b|\bpermitAll\b|\b\w+\.ignoring\(""")

        const val RANDOM_DATA =
            "A test's values are the same on every run: one that changes makes a failure, or a mutant, come and go. " +
                "Give the fixture a fixed default, take a unique key from the fixtures file's prefix and counter, " +
                "seed a Random with a literal, and use @TempDir for a folder."
        const val UNMARKED =
            "A test marks its parts, so a reader sees what it proves: // Given, // When and // Then, each with a " +
                "one-line description, such as `// When the customer places it`. Give the When and the Then a line " +
                "each, never a bare marker or `// When / Then`. A test with nothing to arrange leaves out the Given."
        const val ASSERTS_NOTHING =
            "A test that asserts nothing passes whatever the code does. Assert the outcome it is named for; where " +
                "that is not failing, say so with assertDoesNotThrow."
        const val SLEEP =
            "A sleep is too short on a slow machine and wasted on a fast one. Wait for the outcome with Awaitility's " +
                "await().untilAsserted { … }, hold a fake's answer with a CountDownLatch, or test a coroutine in " +
                "runTest."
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
                "Remove the permitAll, CORS setting, @WithMockUser or addFilters = false: the UI reaches the API " +
                "through the shell, and a test sends its request .with(localCaller())."
    }
}
