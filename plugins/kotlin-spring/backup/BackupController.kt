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

/** Where a restore kept the data it replaced. */
data class Restored(val safetyCopy: String)

/**
 * What the shell asks before its dialogs: the largest file, in bytes, a restore takes, a backup's
 * file [extension], and where a restore keeps the data it replaces ([BackupFormat.safetyCopies]).
 */
data class Limits(val maxRestoreSize: Long, val extension: String, val safetyCopies: String)

/**
 * Backup and restore, as the desktop shell's File ▸ Back up… and File ▸ Restore… call them
 * (skrymer-ai ADR 0035, ADR 0039), the same for either database [Backups] runs on. Only the
 * shell's own token reaches them (LocalApiSecurity), never the UI's or the API key. No file path
 * crosses HTTP: a backup is the response's body, a restore the request's, and the shell reads and
 * writes the user's files.
 */
@RestController
@RequestMapping("/api/backup")
class BackupController(private val backups: Backups) {
    /**
     * The live database, backed up while the app keeps serving. SQLite's backup API and pg_dump each
     * write a file, so the backup is staged in the staging folder, then sent and deleted.
     */
    @GetMapping
    fun backUp(response: HttpServletResponse) {
        val file = backups.stagingFile("backup")
        try {
            backups.backUpTo(file)
            response.contentType = backups.format.mediaType
            response.setContentLengthLong(Files.size(file))
            response.setHeader(
                HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment().filename("backup.${backups.format.extension}").build().toString(),
            )
            Files.copy(file, response.outputStream)
        } finally {
            file.deleteIfExists()
        }
    }

    /** The restore's size limit, which the shell checks a file against before uploading it, and the backups' format. */
    @GetMapping("/limits")
    fun limits(): Limits = Limits(backups.maxRestoreSize, backups.format.extension, backups.format.safetyCopies)

    /** Replaces the live data with the backup in the request's body, once it passes every check. */
    @PutMapping
    fun restore(request: HttpServletRequest): Restored =
        Restored(backups.restore(request.inputStream, request.contentLengthLong))

    @ExceptionHandler
    fun refused(error: RestoreRefused): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.UNPROCESSABLE_CONTENT, error.message.orEmpty())

    @ExceptionHandler
    fun blocked(error: RestoreBlocked): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, error.message.orEmpty())

    @ExceptionHandler
    fun tooLarge(error: RestoreTooLarge): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.CONTENT_TOO_LARGE, error.message.orEmpty())

    @ExceptionHandler
    fun noRoom(error: RestoreNoRoom): ProblemDetail =
        ProblemDetail.forStatusAndDetail(HttpStatus.INSUFFICIENT_STORAGE, error.message.orEmpty())
}
