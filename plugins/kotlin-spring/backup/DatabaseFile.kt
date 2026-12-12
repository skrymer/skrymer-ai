package {{package}}.backup

import java.net.URLDecoder
import java.nio.file.Path

private const val JDBC_SQLITE = "jdbc:sqlite:"

/**
 * The file a SQLite JDBC [url] names, as a plain path or a `file:` URI, its query left out
 * (https://www.sqlite.org/uri.html): backup and restore copy that file and keep its safety copies
 * beside it (skrymer-ai ADR 0035). A database in memory, or another database's URL, has no such
 * file, so the app fails at startup saying so.
 */
fun databaseFile(url: String): Path {
    val name = url.takeIf { it.startsWith(JDBC_SQLITE) }?.removePrefix(JDBC_SQLITE)
    check(name != null && !inMemory(name)) { "Backup and restore needs the database in a SQLite file, not $url." }
    val path = name.substringBefore('?').let { if (it.startsWith("file:")) fileUriPath(it) else it }
    return Path.of(path).toAbsolutePath()
}

/** Whether [name] opens a database in memory, by SQLite's special name or a URI's `mode=memory`. */
private fun inMemory(name: String): Boolean =
    name.isEmpty() || name.startsWith(":memory:") || name.startsWith("file::memory:") ||
        Regex("[?&]mode=memory(&|$)").containsMatchIn(name)

/**
 * The path of a `file:` URI, `file:/abs`, `file:///abs`, `file://localhost/abs` or `file:relative`,
 * its %-escapes decoded; SQLite takes no authority other than an empty one or localhost.
 */
private fun fileUriPath(uri: String): String {
    val rest = uri.removePrefix("file:")
    val path = if (rest.startsWith("//")) "/" + rest.removePrefix("//").substringAfter('/', "") else rest
    return URLDecoder.decode(path.replace("+", "%2B"), Charsets.UTF_8)
}
