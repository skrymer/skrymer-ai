package {{package}}.backup

import java.nio.file.Path
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.util.unit.DataSize

/**
 * Backup and restore's settings (skrymer-ai ADR 0035).
 *
 * [maxRestoreSize] is the largest file a restore takes; the shell asks it before uploading. A restore
 * needs room for the upload and a safety copy, so the limit keeps a stray upload from filling the
 * disk; 1GB is far beyond a desktop app's data. Raise `app.backup.max-restore-size` for an app whose
 * data outgrows it.
 *
 * [stagingDir] is where a backup on its way out and an upload on its way in are staged, the
 * temporary folder unless set: it needs room for one copy of the data. [busyRetries] is how many
 * times, 100ms apart, a backup or restore tries again while another connection holds a lock it
 * needs, beyond the database's own busy timeout on each.
 */
@ConfigurationProperties("app.backup")
data class BackupProperties(
    val maxRestoreSize: DataSize = DataSize.ofGigabytes(1),
    val stagingDir: Path = Path.of(System.getProperty("java.io.tmpdir")),
    val busyRetries: Int = 50,
)
