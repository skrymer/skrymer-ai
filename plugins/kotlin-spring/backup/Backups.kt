package {{package}}.backup

import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path

/** A restore refused for [message], a sentence the shell shows the user; the live data is untouched. */
class RestoreRefused(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** A restore something else holding the database stopped; the live data is untouched. */
class RestoreBlocked(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** A restore whose body is over the size limit; the live data is untouched. */
class RestoreTooLarge(message: String) : RuntimeException(message)

/** A restore the disk has too little room for; the live data is untouched. */
class RestoreNoRoom(message: String) : RuntimeException(message)

/**
 * What a backup of this app's database is, which the shell asks before its dialogs, so it holds
 * nothing of either database: the file's [extension], its [mediaType], and [safetyCopies], where a
 * restore keeps the data it replaces, worded to follow "the data as it is now is saved first, ".
 */
data class BackupFormat(val extension: String, val mediaType: String, val safetyCopies: String)

/**
 * Backs up and restores the app's data while it runs, behind the shell's File ▸ Back up… and File ▸
 * Restore… (skrymer-ai ADR 0035, ADR 0039): one implementation per database the app can run on,
 * SQLite's online backup API or PostgreSQL's pg_dump and pg_restore, the wizard writing the one its
 * database needs. A backup has every table, a new one included, with no code here.
 */
interface Backups {
    /** The largest file a restore takes, in bytes, which the shell checks a file against before uploading it. */
    val maxRestoreSize: Long

    val format: BackupFormat

    /** A new file in the staging folder named for [what], for a backup or an upload on its way. */
    fun stagingFile(what: String): Path

    /** Backs the live data up to [target] while the app keeps serving. */
    fun backUpTo(target: Path)

    /**
     * Replaces the live data with the backup in [body], of [declaredLength] bytes or -1 when unknown,
     * once it has passed every check; answers where the data it replaced is kept, as the shell shows it.
     */
    fun restore(body: InputStream, declaredLength: Long): String
}

private const val BUFFER = 64 * 1024
private const val KIB = 1024L

/**
 * Writes [body] to [staged], refusing it before it is read when [declaredLength] is over [limit]
 * bytes, and as it is read once it passes them.
 */
internal fun stageUpload(body: InputStream, declaredLength: Long, staged: Path, limit: Long) {
    if (declaredLength > limit) throw tooLarge(limit)
    Files.newOutputStream(staged).use { out ->
        val buffer = ByteArray(BUFFER)
        var total = 0L
        var read = body.read(buffer)
        while (read >= 0) {
            total += read
            if (total > limit) throw tooLarge(limit)
            out.write(buffer, 0, read)
            read = body.read(buffer)
        }
    }
}

internal fun tooLarge(limit: Long) = RestoreTooLarge("The file is over the ${readable(limit)} limit.")

/** [bytes] in the largest of GB, MB and KB that divides them, else in bytes. */
internal fun readable(bytes: Long): String =
    listOf("GB" to KIB * KIB * KIB, "MB" to KIB * KIB, "KB" to KIB)
        .firstOrNull { (_, unit) -> bytes % unit == 0L }
        ?.let { (name, unit) -> "${bytes / unit}$name" }
        ?: "${bytes}B"
