package {{package}}.backup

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
