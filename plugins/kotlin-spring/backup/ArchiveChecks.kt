package {{package}}.backup

import {{package}}.database.AppDatabase
import {{package}}.database.EmbeddedPostgres
import {{package}}.database.ToolFailed
import java.nio.file.Files
import java.nio.file.Path
import kotlin.io.path.deleteIfExists

/**
 * The check a restored, migrated archive passes before it goes live (skrymer-ai ADR 0039): its
 * schema is the live database's, at the same schema version, to the letter. The restore role that
 * staged it is no superuser, so an event trigger, or any statement only a superuser runs, failed
 * already; but once the database is the app's user's, a superuser's, any code a crafted archive
 * brought would run with its rights: a SECURITY DEFINER function as its owner
 * (https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY), any other
 * from a trigger, rule, view, policy, operator, cast, column default, check or index expression the
 * app's own SQL sets off. Comparing the whole schema, as pg_dump writes it, covers every kind of
 * object, those a list of kinds would miss among them, and pg_dump reads the catalogs with an empty
 * search_path, so nothing in the staged database changes what it reads. Rows are data, and aren't
 * compared.
 */
internal object ArchiveChecks {
    /**
     * Refuses the database [staged] when its schema isn't the live one's, naming the objects that
     * differ; [scratch] gives a file for each schema, deleted after.
     */
    fun refuseForeignSchema(database: AppDatabase, staged: String, scratch: (String) -> Path) {
        val own = schemaOf(database, EmbeddedPostgres.DATABASE, scratch("schema"))
        val theirs = try {
            schemaOf(database, staged, scratch("schema"))
        } catch (failed: ToolFailed) {
            refuse("The backup's database couldn't be checked, so nothing was changed: ${failed.message}", failed)
        }
        val differing = (own.keys + theirs.keys).filter { own[it] != theirs[it] }.sorted()
        if (differing.isNotEmpty()) {
            val named = differing.take(NAMED).joinToString() + if (differing.size > NAMED) ", …" else ""
            refuse("The backup's database differs from this app's in $named. It isn't a backup of this app.")
        }
    }

    /** The schema of [name], dumped into [file], each object's SQL by its kind, schema and name. */
    private fun schemaOf(database: AppDatabase, name: String, file: Path): Map<String, String> = try {
        database.dump(file, name, schemaOnly = true)
        objects(Files.readAllLines(file))
    } finally {
        file.deleteIfExists()
    }

    /**
     * Each object in a schema-only dump, as every line from the header pg_dump writes before it
     * (`--`, `-- Name: <name>; Type: <kind>; Schema: <schema>; Owner: -`, `--`) to the next, and what
     * comes before the first as the preamble: every line is compared but the headers and the two
     * lines that carry the dump's random key, `\restrict <key>` and `\unrestrict <key>`
     * (CVE-2025-8714), so a line in a function's body is compared whatever it starts with.
     */
    private fun objects(lines: List<String>): Map<String, String> {
        val key = lines.firstOrNull { it.startsWith(RESTRICT) }?.removePrefix(RESTRICT)
        val keyed = if (key == null) emptySet() else setOf("$RESTRICT$key", "$UNRESTRICT$key")
        val headers = lines.indices.mapNotNull { at ->
            val header = HEADER.matchEntire(lines[at])
            if (header != null && lines.getOrNull(at - 1) == "--" && lines.getOrNull(at + 1) == "--") {
                at to keyOf(header)
            } else {
                null
            }
        }
        val objects = mutableMapOf<String, StringBuilder>()
        (listOf(-1 to PREAMBLE) + headers).forEachIndexed { index, (start, name) ->
            val from = if (start < 0) 0 else start + 2
            val to = headers.getOrNull(index)?.let { (next) -> next - 1 } ?: lines.size
            val text = objects.getOrPut(name, ::StringBuilder)
            lines.subList(from, to).filter { it !in keyed }.forEach { text.appendLine(it) }
        }
        return objects.mapValues { it.value.toString() }
    }

    private fun keyOf(header: MatchResult): String {
        val (name, kind, schema) = header.destructured
        return if (schema == "-") "$kind $name" else "$kind $schema.$name"
    }

    private val HEADER = Regex("""-- Name: (.*); Type: (.*); Schema: (.*); Owner: .*""")
    private const val RESTRICT = "\\restrict "
    private const val UNRESTRICT = "\\unrestrict "
    private const val PREAMBLE = "the preamble"

    /** How many differing objects a refusal names. */
    private const val NAMED = 5
}
