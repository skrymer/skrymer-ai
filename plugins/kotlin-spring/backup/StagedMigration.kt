package {{package}}.backup

import javax.sql.DataSource
import org.flywaydb.core.Flyway
import org.flywaydb.core.api.FlywayException
import org.flywaydb.core.api.MigrationState
import org.flywaydb.core.api.pattern.ValidatePattern

/**
 * Brings a staged backup, on [staged], to this app's schema with the app's own Flyway, [own]
 * (skrymer-ai ADR 0035): refuses it unless Flyway knows its history as this app's, at this app's
 * version or an older one, then migrates it, refusing it when Flyway fails on it, a migration on its
 * data among them. Each refusal is a sentence the shell shows the user.
 */
internal fun migrateStaged(own: Flyway, staged: DataSource) {
    val flyway = Flyway.configure(own.configuration.classLoader)
        .configuration(own.configuration)
        .dataSource(staged)
        .ignoreMigrationPatterns(*own.configuration.ignoreMigrationPatterns, ValidatePattern.fromPattern(PENDING))
        .load()
    try {
        val info = flyway.info()
        if (info.applied().isEmpty()) refuse("The file has no schema history: it isn't a backup of this app.")
        if (info.all().any { it.state in FUTURE }) {
            refuse(
                "The backup is from a newer version of the app, at schema version ${info.current()?.version}. " +
                    "Update the app, then restore it.",
            )
        }
        val validation = flyway.validateWithResult()
        if (!validation.validationSuccessful) {
            refuse("The backup's schema history doesn't match this app's: ${validation.allErrorMessages}")
        }
        flyway.migrate()
    } catch (error: FlywayException) {
        refuse("The backup couldn't be brought up to this app's schema: ${error.message}", error)
    }
}

/** Refuses the restore, saying [message]. */
internal fun refuse(message: String, cause: Throwable? = null): Nothing = throw RestoreRefused(message, cause)

private const val PENDING = "*:pending"
private val FUTURE = setOf(MigrationState.FUTURE_SUCCESS, MigrationState.FUTURE_FAILED)
