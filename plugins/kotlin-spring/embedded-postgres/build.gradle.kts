import java.net.InetAddress
import java.net.ServerSocket
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.HexFormat
import java.util.concurrent.TimeUnit
import javax.inject.Inject

// The PostgreSQL the app keeps its data in, which it starts itself as a child process (skrymer-ai
// ADR 0037): theseus-rs's portable build of the server, downloaded once into Gradle's cache and checked
// against its SHA-256, then cut down in build/postgresql to the server, initdb, pg_dump and pg_restore,
// the modules and libraries they load, and their licences. bootRun, the tests and jOOQ's code
// generation run it from there, and the desktop shell ships the same folder.
val postgresql = layout.buildDirectory.dir("postgresql")

/** What of a theseus-rs build the app keeps, whichever major it is. */
val postgresqlKept = listOf(
	"LICENSE", "COPYRIGHT",
	"bin/postgres", "bin/initdb", "bin/pg_dump", "bin/pg_restore",
	// The server's modules: every extension and encoding conversion it ships.
	"lib/*.so",
	// What the binaries and modules load, found by reading each one's needed libraries; libc's own come from the machine.
	"lib/libcom_err.so.2", "lib/libcrypto.so.3", "lib/libgcc_s.so.1", "lib/libgssapi_krb5.so.2", "lib/libicudata.so.72",
	"lib/libicui18n.so.72", "lib/libicuuc.so.72", "lib/libk5crypto.so.3", "lib/libkeyutils.so.1", "lib/libkrb5.so.3",
	"lib/libkrb5support.so.0", "lib/liblz4.so.1", "lib/liblzma.so.5", "lib/libossp-uuid.so.16", "lib/libpq.so.5",
	"lib/libssl.so.3", "lib/libstdc++.so.6", "lib/libxml2.so.2", "lib/libxslt.so.1", "lib/libz.so.1", "lib/libzstd.so.1",
	"share/**",
	// The Debian copyright files of the packages those libraries come from.
	*listOf(
		"libcom-err2", "libgcc-s1", "libgssapi-krb5-2", "libicu72", "libk5crypto3", "libkeyutils1", "libkrb5-3",
		"libkrb5support0", "liblz4-1", "liblzma5", "libossp-uuid16", "libssl3", "libstdc++6", "libxml2", "libxslt1.1",
		"zlib1g", "libzstd1",
	).map { "dependency-notices/${it}_amd64/**" }.toTypedArray(),
)

// No development files, and no PL/Python: it loads libpython, whose licence isn't the server's.
val postgresqlLeft = listOf("lib/lib*.so", "lib/*plpython*", "share/extension/*plpython*")

val postgresqlBinaries = tasks.register<PostgresqlBinaries>("postgresqlBinaries") {
	description = "Downloads the pinned PostgreSQL and keeps what the app runs in build/postgresql."
	url = "{{binaries}}"
	sha256 = "{{sha256}}"
	cache = File(gradle.gradleUserHomeDir, "caches/postgresql-binaries")
	into = postgresql
	kept = postgresqlKept
	left = postgresqlLeft
}

// The major the app shipped before, which the tests make a cluster with and upgrade to the pinned one, as an app
// update does on a user's machine (skrymer-ai ADR 0038), and the desktop shell's end-to-end tests too. Bumping the
// pin to a new major moves the old pin here, so the upgrade from what users run now stays tested.
val postgresqlPrevious = layout.buildDirectory.dir("postgresql-previous")

val previousPostgresqlBinaries = tasks.register<PostgresqlBinaries>("previousPostgresqlBinaries") {
	description = "Downloads the PostgreSQL major the app shipped before into build/postgresql-previous, for the upgrade's tests."
	url = "{{previousBinaries}}"
	sha256 = "{{previousSha256}}"
	cache = File(gradle.gradleUserHomeDir, "caches/postgresql-binaries")
	into = postgresqlPrevious
	kept = postgresqlKept
	left = postgresqlLeft
}

/**
 * Downloads [url] into [cache] unless it is there already, refusing it unless its SHA-256 is
 * [sha256], unpacks it, and keeps in [into] the files [kept] names but [left]. Symbolic links are
 * copied as the files they name, so the folder ships as plain files.
 */
abstract class PostgresqlBinaries @Inject constructor(private val files: FileSystemOperations) : DefaultTask() {
	@get:Input abstract val url: Property<String>
	@get:Input abstract val sha256: Property<String>
	@get:Input abstract val kept: ListProperty<String>
	@get:Input abstract val left: ListProperty<String>
	@get:Internal abstract val cache: DirectoryProperty
	@get:OutputDirectory abstract val into: DirectoryProperty

	@TaskAction
	fun install() {
		val os = System.getProperty("os.name")
		val arch = System.getProperty("os.arch")
		if (os != "Linux" || arch !in setOf("amd64", "x86_64")) {
			throw GradleException("the app's PostgreSQL is built for x86_64 Linux alone, and this is $os on $arch (skrymer-ai ADR 0037)")
		}
		val archive = cache.file(url.get().substringAfterLast('/')).get().asFile
		if (!archive.exists() || sha256Of(archive) != sha256.get()) download(archive)
		val unpacked = temporaryDir.resolve("unpacked")
		unpacked.deleteRecursively()
		unpacked.mkdirs()
		val tar = ProcessBuilder("tar", "-xzf", archive.path, "-C", unpacked.path, "--strip-components=1").inheritIO().start()
		if (tar.waitFor() != 0) throw GradleException("tar couldn't unpack $archive")
		val staged = temporaryDir.resolve("kept")
		files.sync {
			from(unpacked) {
				include(kept.get())
				exclude(left.get())
			}
			into(staged)
		}
		unpacked.deleteRecursively()
		// Replaced whole, never written over: a server still running from the folder, such as an IDE's test run's,
		// keeps the files it runs, which Linux refuses to write to while they run.
		val target = into.get().asFile
		target.deleteRecursively()
		Files.move(staged.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE)
	}

	private fun download(archive: File) {
		archive.parentFile.mkdirs()
		val part = File("${archive.path}.part")
		val client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).build()
		val request = HttpRequest.newBuilder(URI(url.get())).build()
		val response = client.send(request, HttpResponse.BodyHandlers.ofFile(part.toPath()))
		if (response.statusCode() != 200) throw GradleException("${url.get()} answered ${response.statusCode()}")
		val actual = sha256Of(part)
		if (actual != sha256.get()) {
			part.delete()
			throw GradleException("${url.get()} has the SHA-256 $actual, not the pinned ${sha256.get()}: it was not used")
		}
		Files.move(part.toPath(), archive.toPath(), StandardCopyOption.REPLACE_EXISTING)
	}

	private fun sha256Of(file: File): String {
		val digest = MessageDigest.getInstance("SHA-256")
		file.inputStream().use { input ->
			val buffer = ByteArray(1 shl 16)
			while (true) {
				val read = input.read(buffer)
				if (read < 0) break
				digest.update(buffer, 0, read)
			}
		}
		return HexFormat.of().formatHex(digest.digest())
	}
}

// jOOQ's Kotlin is generated from the versioned migrations, which Flyway applies to a throwaway PostgreSQL
// cluster under build/, started from the same binaries with no container, into {{jooqSources}}, which is
// committed: run generateJooqClasses after a migration and commit what changes. The check and CI regenerate it
// and fail on a difference (skrymer-ai ADR 0030).
val jooqSources = layout.projectDirectory.dir("{{jooqSources}}")
val codegenPostgresql = gradle.sharedServices.registerIfAbsent("codegenPostgresql", CodegenPostgresql::class) {
	parameters.binaries = postgresql
	parameters.cluster = layout.buildDirectory.dir("jooq/postgresql")
}

jooq {
	// The plugin's connection is PostgreSQL's by default: its postgres database, user and password. The port is
	// the one the server binds, given as the task runs.
	withoutContainer {
		db {
			host = "127.0.0.1"
		}
	}
}

tasks.generateJooqClasses {
	dependsOn(postgresqlBinaries)
	usesService(codegenPostgresql)
	schemas.set(listOf("public"))
	// Its tables are generated in the default schema, so the SQL names none, and runs on whatever database the app connects to.
	outputSchemaToDefault.add("public")
	basePackageName.set("{{package}}.jooq")
	migrationLocations.setFromFilesystem("{{migrations}}")
	outputDirectory.set(jooqSources)
	// No source set takes the output, so compiling never runs the task.
	targetSourceSet.set("none")
	usingJavaConfig {
		withName("org.jooq.codegen.KotlinGenerator")
		generate.withKotlinNotNullRecordAttributes(true)
	}
	val server = codegenPostgresql
	doFirst {
		val port = server.get().start()
		withoutContainer {
			db {
				host = "127.0.0.1"
				this.port = port
			}
		}
	}
{{dropHash}}
}

/**
 * The throwaway PostgreSQL jOOQ's code generation connects to: a fresh cluster under build/ on a free
 * loopback port, picked as it starts and picked again if something takes it first, trusting its
 * connections, with no data worth an fsync, stopped when the build ends, whether the generation passed
 * or not.
 */
abstract class CodegenPostgresql : BuildService<CodegenPostgresql.Parameters>, AutoCloseable {
	interface Parameters : BuildServiceParameters {
		val binaries: DirectoryProperty
		val cluster: DirectoryProperty
	}

	private var server: Process? = null
	private var port = 0

	/** Starts the server unless it runs, and returns the port it listens on. */
	@Synchronized
	fun start(): Int {
		if (server?.isAlive == true) return port
		val bin = parameters.binaries.get().asFile.resolve("bin")
		val cluster = parameters.cluster.get().asFile
		val running = serversUnder(cluster)
		running.firstOrNull(::isLiveRun)?.let {
			throw GradleException("another build's code generation runs PostgreSQL (pid ${it.pid()}) on $cluster: let it finish")
		}
		running.forEach(::stop)
		cluster.deleteRecursively()
		cluster.parentFile.mkdirs()
		val initdb = ProcessBuilder(
			bin.resolve("initdb").path, "-D", cluster.path, "--username=postgres", "--auth=trust", "--encoding=UTF8",
			"--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--no-instructions",
		).redirectErrorStream(true).start()
		val said = initdb.inputStream.bufferedReader().readText()
		if (initdb.waitFor() != 0) throw GradleException("initdb failed:\n$said")
		val log = cluster.resolveSibling("postgresql.log")
		repeat(PORT_ATTEMPTS) {
			val free = ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { it.localPort }
			val process = ProcessBuilder(
				bin.resolve("postgres").path, "-D", cluster.path, "-p", free.toString(),
				"-c", "listen_addresses=127.0.0.1", "-c", "unix_socket_directories=", "-c", "fsync=off",
			).redirectErrorStream(true).redirectOutput(log).start()
			server = process
			val lock = cluster.resolve("postmaster.pid")
			val deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(1)
			while (lock.readLinesOrEmpty().getOrNull(7)?.trim() != "ready") {
				if (!process.isAlive && PORT_TAKEN in log.readText()) break
				if (!process.isAlive || System.nanoTime() > deadline) {
					throw GradleException("the code generation's PostgreSQL didn't start: see $log")
				}
				Thread.sleep(20)
			}
			if (process.isAlive) {
				port = free
				return port
			}
		}
		throw GradleException("the code generation's PostgreSQL found each of the $PORT_ATTEMPTS ports it tried taken: see $log")
	}

	override fun close() {
		server?.let { stop(it.toHandle()) }
	}

	companion object {
		/** What a server logs when its port is taken, and how many ports it tries. */
		private const val PORT_TAKEN = "Address already in use"
		private const val PORT_ATTEMPTS = 3

		/**
		 * The servers running on clusters under [root], from each postmaster.pid naming a live postgres on
		 * its folder: the pid may since have gone to another program, or another PostgreSQL.
		 */
		fun serversUnder(root: File): List<ProcessHandle> =
			root.walkTopDown().filter { it.name == "postmaster.pid" }.mapNotNull { lock ->
				val folder = lock.parentFile.absolutePath
				lock.readLinesOrEmpty().firstOrNull()?.trim()?.toLongOrNull()?.let { ProcessHandle.of(it).orElse(null) }
					// One run from binaries since replaced, as postgresqlBinaries replaces them, reads "… (deleted)" in /proc.
					?.takeIf { it.isAlive && it.info().command().orElse("").removeSuffix(" (deleted)").endsWith("/postgres") }
					?.takeIf { server -> server.info().arguments().map { folder in it }.orElse(false) }
			}.toList()

		/** Whether [server]'s parent is a running Java: a live test run's, the IDE's or another build's, never to be stopped. */
		fun isLiveRun(server: ProcessHandle) =
			server.parent().filter { it.isAlive }.flatMap { it.info().command() }.map { it.endsWith("/java") }.orElse(false)

		/** A fast shutdown, SIGINT, which Java's destroy can't send, then a kill after half a minute. */
		fun stop(process: ProcessHandle) {
			if (!process.isAlive) return
			ProcessBuilder("kill", "-INT", process.pid().toString()).start().waitFor()
			runCatching { process.onExit().get(30, TimeUnit.SECONDS) }.onFailure { process.destroyForcibly() }
		}

		private fun File.readLinesOrEmpty() = runCatching { readLines() }.getOrDefault(emptyList())
	}
}

// bootRun runs the app's PostgreSQL from build/postgresql, named in APP_POSTGRES_BINARIES as the desktop shell names the one it ships.
tasks.bootRun {
	dependsOn(postgresqlBinaries)
	environment("APP_POSTGRES_BINARIES", postgresql.get().asFile.absolutePath)
}

// Tests run on the same binaries, never the app's data or a container, the upgrade's on the previous major's too:
// each run on clusters in a folder of its own under build/test-data, named in app.data-dir. A folder an earlier run
// left is deleted, once any server a killed run left there is stopped, unless a live run uses it: one whose server's
// parent is a running Java, such as the IDE's, or one younger than a minute, whose server may not have started yet.
tasks.withType<Test>().configureEach {
	dependsOn(postgresqlBinaries, previousPostgresqlBinaries)
	environment("APP_POSTGRES_BINARIES", postgresql.get().asFile.absolutePath)
	environment("APP_POSTGRES_PREVIOUS_BINARIES", postgresqlPrevious.get().asFile.absolutePath)
	val testData = layout.buildDirectory.dir("test-data").get().asFile
	doFirst {
		val settled = System.currentTimeMillis() - TimeUnit.MINUTES.toMillis(1)
		testData.listFiles().orEmpty().filter { it.lastModified() < settled }.forEach { folder ->
			val servers = CodegenPostgresql.serversUnder(folder)
			if (servers.none(CodegenPostgresql::isLiveRun)) {
				servers.forEach(CodegenPostgresql::stop)
				folder.deleteRecursively()
			}
		}
		val run = testData.resolve("run-${System.currentTimeMillis()}").also { it.mkdirs() }
		systemProperty("app.data-dir", run.absolutePath)
	}
}
