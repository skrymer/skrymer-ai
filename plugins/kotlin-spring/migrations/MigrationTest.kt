/*
 * Runs every migration with Flyway against a real {{database}} in a container, the way the app's
 * own start runs them. It fails on a migration that won't apply or won't validate, and on a
 * migration on origin's default branch, which some database has applied, that this branch edited:
 * the default branch's migrations are applied first, then this branch's validate on top of them.
 * Without origin/HEAD or origin/main, with migrations read from elsewhere than classpath:db/migration,
 * or with class-based migrations on the default branch, that check is skipped and says why.
 * It also holds Flyway's guards on: an applied migration whose checksum changed stops the start, and
 * none runs out of order or baselines over a database it didn't create.
 *
 * /core:setup writes this test when the root has none, and never rewrites it. Fix a failure in the
 * migrations, with a new migration at the next version; never by weakening the test.
 */
import java.nio.file.Files
import java.nio.file.Path
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase
import org.springframework.boot.jdbc.test.autoconfigure.JdbcTest
import org.springframework.boot.SpringBootConfiguration
import org.springframework.boot.testcontainers.service.connection.ServiceConnection
import org.springframework.context.annotation.Bean
import {{container}}

@JdbcTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class MigrationTest {
    @Autowired
    lateinit var flyway: Flyway

    @Test
    fun `every migration applies to an empty database and validates`() {
        flyway.validate()
        assertThat(flyway.info().pending()).isEmpty()
    }

    @Test
    fun `the default branch's migrations, already applied, upgrade to this branch's unchanged`() {
        assumeTrue(skipped == null, skipped)
    }

    @Test
    fun `an applied migration whose checksum changes stops the start, and none runs out of order`() {
        assertThat(flyway.configuration.isValidateOnMigrate).isTrue()
        assertThat(flyway.configuration.isOutOfOrder).isFalse()
        assertThat(flyway.configuration.isBaselineOnMigrate).isFalse()
    }

    @SpringBootConfiguration(proxyBeanMethods = false)
    class Database {
        @Bean
        @ServiceConnection
        fun container() = {{class}}("{{image}}")

        @Bean
        fun fromTheDefaultBranch() = FlywayMigrationStrategy { flyway ->
            skipped = upgradeFromTheDefaultBranch(flyway)
            flyway.migrate()
        }
    }

    companion object {
        const val MIGRATIONS = "{{migrations}}"

        /** Why the default branch's migrations weren't applied first, or null once they were. */
        @Volatile
        var skipped: String? = "the database was not migrated"

        /**
         * Applies the migrations on origin's default branch, as databases applied them, to the empty
         * database [flyway] migrates next; else says why not.
         */
        fun upgradeFromTheDefaultBranch(flyway: Flyway): String? =
            try {
                applyTheDefaultBranch(flyway)
                null
            } catch (skip: Skip) {
                skip.message
            }

        /** Why the default branch's migrations can't be applied first. */
        private class Skip(reason: String) : Exception(reason)

        private fun skip(reason: String): Nothing = throw Skip(reason)

        private fun applyTheDefaultBranch(flyway: Flyway) {
            val locations = flyway.configuration.locations.map { it.toString() }
            if (locations != listOf("classpath:db/migration")) skip("the app reads its migrations from $locations")
            val branch = listOf(git("symbolic-ref", "--short", "refs/remotes/origin/HEAD")?.trim(), "origin/main")
                .firstOrNull { it != null && git("rev-parse", "--verify", "--quiet", "$it^{commit}") != null }
                ?: skip("no origin/HEAD or origin/main to read the applied migrations from")
            val classes = listOf("src/main/kotlin/db/migration", "src/main/java/db/migration")
            if (classes.any { !git("ls-tree", "--name-only", branch, "--", it).isNullOrBlank() }) {
                skip("$branch has class-based migrations, which this test doesn't apply")
            }
            val applied = git("ls-tree", "-r", "-z", "--name-only", branch, "--", MIGRATIONS)
                ?: skip("git could not list $MIGRATIONS on $branch")
            val dir = Files.createTempDirectory("applied-migrations")
            try {
                for (file in applied.split('\u0000').filter { it.isNotEmpty() }) {
                    val target = dir.resolve(Path.of(MIGRATIONS).relativize(Path.of(file)))
                    Files.createDirectories(target.parent)
                    val text = gitBytes("show", "$branch:./$file") ?: skip("git could not read $file on $branch")
                    Files.write(target, text)
                }
                Flyway.configure().configuration(flyway.configuration).locations("filesystem:$dir").load().migrate()
            } finally {
                dir.toFile().deleteRecursively()
            }
        }

        private fun gitBytes(vararg args: String): ByteArray? {
            // No git on the path reads as no default branch.
            val git = ProcessBuilder("git", *args).redirectError(ProcessBuilder.Redirect.DISCARD)
            val process = runCatching { git.start() }.getOrNull() ?: return null
            val out = process.inputStream.readBytes()
            return if (process.waitFor() == 0) out else null
        }

        private fun git(vararg args: String) = gitBytes(*args)?.let { String(it) }
    }
}
