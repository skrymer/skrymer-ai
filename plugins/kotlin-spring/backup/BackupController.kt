package {{package}}.backup

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import java.nio.file.Files
import kotlin.io.path.deleteIfExists
import org.springframework.http.ContentDisposition
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.http.ProblemDetail
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** Where a restore saved the data it replaced. */
data class Restored(val safetyCopy: String)

/** The largest file, in bytes, a restore takes. */
data class Limits(val maxRestoreSize: Long)

/**
 * Backup and restore, as the desktop shell's File ▸ Back up… and File ▸ Restore… call them
 * (skrymer-ai ADR 0035). Only the shell's own token reaches them (LocalApiSecurity), never the UI's
 * or the API key. No file path crosses HTTP: a backup is the response's body, a restore the
 * request's, and the shell reads and writes the user's files.
 */
@RestController
@RequestMapping("/api/backup")
class BackupController(private val backups: Backups) {
    /**
     * The live database, backed up while the app keeps serving, as a SQLite file. sqlite-jdbc backs up
     * only to a file, so the backup is staged in the staging folder, then sent and deleted.
     */
    @GetMapping
    fun backUp(response: HttpServletResponse) {
        val file = backups.stagingFile("backup")
        try {
            backups.backUpTo(file)
            response.contentType = SQLITE
            response.setContentLengthLong(Files.size(file))
            response.setHeader(
                HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment().filename("backup.db").build().toString(),
            )
            Files.copy(file, response.outputStream)
        } finally {
            file.deleteIfExists()
        }
    }

    /** The restore's size limit, which the shell checks a file against before uploading it. */
    @GetMapping("/limits")
    fun limits(): Limits = Limits(backups.maxRestoreSize)

    /** Replaces the live data with the SQLite file in the request's body, once it passes every check. */
    @PutMapping
    fun restore(request: HttpServletRequest): Restored =
        Restored(backups.restore(request.inputStream, request.contentLengthLong).toString())

    @ExceptionHandler
    fun refused(error: RestoreRefused): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.UNPROCESSABLE_CONTENT, error.message.orEmpty())

    @ExceptionHandler
    fun blocked(error: RestoreBlocked): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, error.message.orEmpty())

    @ExceptionHandler
    fun tooLarge(error: RestoreTooLarge): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.CONTENT_TOO_LARGE, error.message.orEmpty())

    private companion object {
        /** SQLite's registered media type (https://www.iana.org/assignments/media-types/application/vnd.sqlite3). */
        const val SQLITE = "application/vnd.sqlite3"
    }
}
