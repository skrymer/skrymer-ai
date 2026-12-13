package {{package}}.backup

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
