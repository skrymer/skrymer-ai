package {{package}}.backup

import java.nio.file.Path
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test

/** Where backup and restore find the database: the file its JDBC URL names (skrymer-ai ADR 0035). */
class DatabaseFileTest {
    @Test
    fun `a plain path or a file URI names the file, its query left out and its escapes decoded`() {
        // Given URLs naming one file as a path, with a query, and as file URIs of each form
        val urls = listOf(
            "jdbc:sqlite:/srv/my data/app.db",
            "jdbc:sqlite:/srv/my data/app.db?journal_mode=WAL",
            "jdbc:sqlite:file:/srv/my%20data/app.db?cache=shared",
            "jdbc:sqlite:file:///srv/my%20data/app.db",
        )

        // When each is read
        val files = urls.map(::databaseFile)

        // Then each names /srv/my data/app.db
        assertThat(files).containsOnly(Path.of("/srv/my data/app.db"))
    }

    @Test
    fun `a relative path or file URI resolves against the working folder`() {
        // Given a relative path and a relative file URI

        // When each is read
        val files = listOf("jdbc:sqlite:data/app.db", "jdbc:sqlite:file:data/app.db").map(::databaseFile)

        // Then both name data/app.db in the working folder
        assertThat(files).containsOnly(Path.of("data/app.db").toAbsolutePath())
    }

    @Test
    fun `a database in memory, or a URL that isn't SQLite's, fails at once, saying backup needs a file`() {
        // Given URLs of databases with no file, and one of another database
        val urls = listOf(
            "jdbc:sqlite::memory:",
            "jdbc:sqlite:",
            "jdbc:sqlite:file::memory:?cache=shared",
            "jdbc:sqlite:file:app?mode=memory",
            "jdbc:postgresql://localhost/app",
        )

        // When each is read
        // Then each fails, saying why
        urls.forEach { url ->
            assertThatThrownBy { databaseFile(url) }
                .isInstanceOf(IllegalStateException::class.java)
                .hasMessageContaining("needs the database in a SQLite file")
        }
    }
}
