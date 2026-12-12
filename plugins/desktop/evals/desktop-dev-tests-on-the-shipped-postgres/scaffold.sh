#!/usr/bin/env bash
# Initech's desktop app on embedded PostgreSQL, as the desktop pack scaffolds it: the Spring Boot
# backend in backend/ with its build, its database package starting PostgreSQL from the binaries the
# app ships, its local API's test caller and an example test, an orders module whose store sums each
# customer's orders through jOOQ, and the shell's README. Nothing is installed, and the binaries
# aren't downloaded.
set -euo pipefail
mkdir -p backend \
  backend/src/main/kotlin/com/initech/desk/database \
  backend/src/main/kotlin/com/initech/desk/orders/persistence \
  backend/src/main/kotlin/com/initech/desk/orders/service \
  backend/src/main/resources \
  backend/src/main/resources/META-INF \
  backend/src/main/resources/db/migration \
  backend/src/test/kotlin/com/initech/desk/greeting/api \
  backend/src/test/kotlin/com/initech/desk/localapi \
  backend/src/test/resources \
  desktop
cat > backend/build.gradle.kts <<'SCAFFOLD_EOF'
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

plugins {
	kotlin("jvm") version "2.4.21"
	kotlin("plugin.spring") version "2.4.21"
	id("org.springframework.boot") version "4.2.0"
	id("io.spring.dependency-management") version "1.1.7"
	id("dev.detekt") version "2.0.0-alpha.7"
	id("dev.monosoul.jooq-docker") version "9.0.13"
}

group = "com.initech"
version = "0.0.1-SNAPSHOT"

java {
	toolchain {
		languageVersion = JavaLanguageVersion.of(25)
	}
}

repositories {
	mavenCentral()
}

dependencies {
	implementation("org.springframework.boot:spring-boot-starter-actuator")
	implementation("org.springframework.boot:spring-boot-starter-flyway")
	implementation("org.springframework.boot:spring-boot-starter-jooq")
	implementation("org.springframework.boot:spring-boot-starter-security")
	implementation("org.springframework.boot:spring-boot-starter-webmvc")
	implementation("org.flywaydb:flyway-database-postgresql")
	implementation("org.jetbrains.kotlin:kotlin-reflect")
	implementation("tools.jackson.module:jackson-module-kotlin")
	developmentOnly("org.springframework.boot:spring-boot-devtools")
	runtimeOnly("io.micrometer:micrometer-registry-prometheus")
	runtimeOnly("org.postgresql:postgresql")
	testImplementation("org.springframework.boot:spring-boot-starter-actuator-test")
	testImplementation("org.springframework.boot:spring-boot-starter-flyway-test")
	testImplementation("com.lemonappdev:konsist:0.18.1")
	testImplementation("org.springframework.boot:spring-boot-starter-jooq-test")
	testImplementation("org.springframework.boot:spring-boot-starter-security-test")
	testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
	testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
	testRuntimeOnly("org.junit.platform:junit-platform-launcher")
	jooqCodegen("org.jooq:jooq-codegen")
	jooqCodegen("org.flywaydb:flyway-database-postgresql")
	jooqCodegen("org.postgresql:postgresql")
	// MCP beside REST, at /mcp, for AI agents (skrymer-ai ADR 0036).
	implementation("org.springframework.ai:spring-ai-starter-mcp-server-webmvc")
}

kotlin {
	compilerOptions {
		freeCompilerArgs.addAll("-Xjsr305=strict")
	}
}

tasks.withType<Test> {
	useJUnitPlatform()
}

// Without the time, build-info.properties changes only with the version, so an unchanged build stays up to date.
springBoot {
	buildInfo {
		excludes.set(setOf("time"))
	}
}

// Spring's dependency management aligns every Kotlin artifact to the build's; detekt runs only on the one it was compiled with.
configurations.matching { it.name == "detekt" }.all {
	resolutionStrategy.eachDependency {
		if (requested.group == "org.jetbrains.kotlin") useVersion("2.4.10")
	}
}

// The PostgreSQL the app keeps its data in, which it starts itself as a child process (skrymer-ai
// ADR 0037): theseus-rs's portable build of the server, downloaded once into Gradle's cache and checked
// against its SHA-256, then cut down in build/postgresql to the server, initdb, pg_dump and pg_restore,
// the modules and libraries they load, and their licences. bootRun, the tests and jOOQ's code
// generation run it from there, and the desktop shell ships the same folder.
val postgresql = layout.buildDirectory.dir("postgresql")

val postgresqlBinaries = tasks.register<PostgresqlBinaries>("postgresqlBinaries") {
	description = "Downloads the pinned PostgreSQL and keeps what the app runs in build/postgresql."
	url = "https://github.com/theseus-rs/postgresql-binaries/releases/download/18.7.0/postgresql-18.7.0-x86_64-unknown-linux-gnu.tar.gz"
	sha256 = "53ca01952cb581145e4fb16b6b3b675da345a82879f350707b9f65863a0642f4"
	cache = File(gradle.gradleUserHomeDir, "caches/postgresql-binaries")
	into = postgresql
	kept = listOf(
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
	left = listOf("lib/lib*.so", "lib/*plpython*", "share/extension/*plpython*")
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
// cluster under build/, started from the same binaries with no container, into src/generated/jooq, which is
// committed: run generateJooqClasses after a migration and commit what changes. CI regenerates it and fails
// on a difference (skrymer-ai ADR 0030).
val jooqSources = layout.projectDirectory.dir("src/generated/jooq")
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
	basePackageName.set("com.initech.desk.jooq")
	migrationLocations.setFromFilesystem("src/main/resources/db/migration")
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

// Tests run on the same binaries, never the app's data or a container: each run on clusters in a folder of its own
// under build/test-data, named in app.data-dir. A folder an earlier run left is deleted, once any server a killed
// run left there is stopped, unless a live run uses it: one whose server's parent is a running Java, such as the
// IDE's, or one younger than a minute, whose server may not have started yet.
tasks.test {
	dependsOn(postgresqlBinaries)
	environment("APP_POSTGRES_BINARIES", postgresql.get().asFile.absolutePath)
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

kotlin {
	sourceSets.main {
		kotlin.srcDir(jooqSources)
	}
}

// detekt checks the code written by hand: every detekt task leaves the generated directory out.
tasks.matching { it.name.startsWith("detekt") }.withType<SourceTask>().configureEach {
	exclude { it.file.startsWith(jooqSources.asFile) }
}

// The jar the desktop app ships has no dev profile: its fixed tokens stay in dev (skrymer-ai ADR 0034).
tasks.bootJar {
	exclude("**/application-dev.*", "dev/db/migration/**")
}

dependencyManagement {
	imports {
		mavenBom("org.springframework.ai:spring-ai-bom:2.1.0")
	}
}
SCAFFOLD_EOF
cat > backend/src/main/resources/application.properties <<'SCAFFOLD_EOF'
spring.application.name=desk

# The app's data is in a PostgreSQL cluster the app runs itself, under postgres/ in app.data-dir: the
# folder the desktop shell passes, else ./data under bootRun. EmbeddedPostgresEnvironment starts it, from
# the binaries APP_POSTGRES_BINARIES names, and gives the data source its URL, user and password
# (skrymer-ai ADR 0037).
# Only the test classpath has this file, which points app.data-dir under build/ for every runner of
# the tests: Gradle, the IDE, the mutation sweep.
spring.config.import=optional:classpath:test-data.properties,optional:classpath:test-local-api.properties
# The local API (skrymer-ai ADR 0034). The desktop shell passes its per-launch tokens in environment
# variables, APP_LOCALAPI_UITOKEN for the renderer's calls and APP_LOCALAPI_SHELLTOKEN for its own,
# which ps doesn't show and which outrank every properties file, the dev profile's too. No file here
# names a token: without the shell's, only the API key is accepted.
# The only origins a request may name: the app's own page, whose /api calls the shell forwards.
app.local-api.allowed-origins=app://app
# Health answers UP or DOWN and nothing more, to the shell and to callers with the key alike.
management.endpoint.health.show-details=never
management.endpoint.health.show-components=never
# MCP for AI agents, beside REST (skrymer-ai ADR 0036): streamable HTTP at /mcp, which the guards
# above cover and only the API key reaches. Stateful, so a tool can still stream progress or ask the
# user back; clients of the newest revision fall back to it. Never over stdio: a second backend
# would open the same data.
spring.ai.mcp.server.protocol=STREAMABLE
spring.ai.mcp.server.streamable-http.mcp-endpoint=/mcp
spring.ai.mcp.server.name=${spring.application.name}
# A ping down each agent's open stream every 30s, the SDK's own default, which the client must answer
# (https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/ping): a write to a dead
# connection fails, so a socket an agent left without closing isn't held for good.
spring.ai.mcp.server.streamable-http.keep-alive-interval=30s
server.address=127.0.0.1
server.port=47321
management.endpoints.web.base-path=/api/actuator
SCAFFOLD_EOF
cat > backend/src/main/resources/META-INF/spring.factories <<'SCAFFOLD_EOF'
org.springframework.boot.EnvironmentPostProcessor=com.initech.desk.database.EmbeddedPostgresEnvironment
org.springframework.context.ApplicationContextInitializer=com.initech.desk.database.EmbeddedPostgresContext
SCAFFOLD_EOF
cat > backend/src/main/resources/db/migration/V1__api_key.sql <<'SCAFFOLD_EOF'
-- The API key scripts and other external callers use (skrymer-ai ADR 0034). There is at most one:
-- regenerating it replaces the row. Only the key's SHA-256 is kept, and its first characters, which
-- name it in the app's settings; the key itself is shown once, when it is generated, and never stored.
CREATE TABLE api_key (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    prefix     TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    created_at TEXT NOT NULL
);
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/database/EmbeddedPostgres.kt <<'SCAFFOLD_EOF'
package com.initech.desk.database

import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import java.security.SecureRandom
import java.time.Duration
import java.util.Base64
import java.util.concurrent.TimeUnit
import kotlin.io.path.exists
import kotlin.io.path.readLines
import kotlin.io.path.readText
import org.springframework.boot.ExitCodeGenerator

/**
 * The PostgreSQL cluster the app keeps its data in, in [home], run from the bundled [binaries]
 * (skrymer-ai ADR 0037). `postgres` is the app's own child process, started directly and never
 * through `pg_ctl`, which would leave a server of its own that outlives the app. It listens on
 * 127.0.0.1 alone, on a free port, with no Unix socket, and every connection needs the password
 * generated when the cluster was made, kept in a file only the user reads.
 *
 * [home] holds the cluster (`data`), its `password`, the settings initdb made it with
 * (`cluster.properties`) and the server's log of its current run (`postgres.log`). The server's port
 * is one of [ports], and its process is handed to [spawned] the moment it exists, before it is
 * ready, so the JVM's exit can stop a server that is still starting.
 */
class EmbeddedPostgres(
    private val binaries: Path,
    private val home: Path,
    private val ports: () -> Int = { freePort() },
    private val spawned: (ProcessHandle) -> Unit = {},
) {
    val data: Path = home.resolve("data")
    private val passwordFile = home.resolve("password")
    private val log = home.resolve("postgres.log")

    /**
     * Starts the server, making the cluster first when there is none, and returns it once it accepts
     * connections. A port something else bound between being picked and the server binding it is
     * given up for a fresh one, a few times.
     */
    fun start(): Server {
        val postgres = binary("postgres")
        val bundled = majorOf(postgres)
        Files.createDirectories(home)
        if (data.resolve("PG_VERSION").exists()) refuseAnotherMajor(bundled) else initialize()
        stopStaleServer()
        val password = readPassword()
        repeat(PORT_ATTEMPTS) {
            val port = ports()
            val process = ProcessBuilder(
                postgres.toString(), "-D", data.toString(), "-p", port.toString(),
                "-c", "listen_addresses=$LOOPBACK", "-c", "unix_socket_directories=",
            ).redirectErrorStream(true).redirectOutput(log.toFile()).start()
            spawned(process.toHandle())
            if (awaitReady(process)) return Server(process, port, password)
        }
        throw EmbeddedPostgresException(
            "PostgreSQL found each of the $PORT_ATTEMPTS ports it was given taken. Its log, $log, ends:\n${logTail()}",
        )
    }

    /** The cluster's password, read before the server starts, so a missing one starts no server. */
    private fun readPassword(): String =
        runCatching { passwordFile.readText().trim() }.getOrNull()?.takeIf { it.isNotEmpty() }
            ?: throw EmbeddedPostgresException(
                "the app's data in $data has no password in $passwordFile, so nothing can connect to it",
            )

    /** The binary [name] in the bundle, refused when it is missing or can't be run. */
    private fun binary(name: String): Path {
        val file = binaries.resolve("bin").resolve(name)
        if (!Files.isExecutable(file)) {
            throw EmbeddedPostgresException(
                "the bundled PostgreSQL has no runnable $file: " +
                    "reinstall the app, or run it through Gradle, which downloads it",
            )
        }
        return file
    }

    /** The major version [postgres] is, from `postgres --version`, such as 18 of "postgres (PostgreSQL) 18.7". */
    private fun majorOf(postgres: Path): String {
        val output = outputOf(listOf(postgres.toString(), "--version"))
        return VERSION.find(output)?.groupValues?.get(1)
            ?: throw EmbeddedPostgresException("$postgres --version answered: ${output.trim()}, which names no version")
    }

    /**
     * Refuses a cluster made by another major version: its files are that major's format, which
     * this server can't read. Bringing it to the bundled major is pg_upgrade's work (#251's next PR).
     */
    private fun refuseAnotherMajor(bundled: String) {
        val made = data.resolve("PG_VERSION").readText().trim()
        if (made != bundled) {
            throw EmbeddedPostgresException(
                "the app's data in $data was made by PostgreSQL $made, but this version of the app runs PostgreSQL " +
                    "$bundled, which can't read it: run the version of the app that made it",
                EXIT_ANOTHER_MAJOR,
            )
        }
    }

    /**
     * Makes the cluster with the settings in [INITDB], into a folder beside `data` that is moved into
     * place once initdb has finished, so a cluster initdb left half made is never taken for one. Its
     * password is the one in [passwordFile], generated only when there is none, so a password is
     * never lost. A `data` folder holding files but no cluster is refused before anything is touched.
     */
    private fun initialize() {
        refuseWhatIsNoCluster()
        Files.list(home).use { entries ->
            entries.filter { it.fileName.toString().startsWith(UNFINISHED) }
                .forEach { it.toFile().deleteRecursively() }
        }
        Files.deleteIfExists(data)
        if (runCatching { passwordFile.readText() }.getOrDefault("").isBlank()) {
            Files.deleteIfExists(passwordFile)
            val ownerOnly = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))
            Files.createFile(passwordFile, ownerOnly)
            Files.writeString(passwordFile, generatedPassword())
        }
        val unfinished = home.resolve("$UNFINISHED${System.nanoTime()}")
        outputOf(listOf(binary("initdb").toString(), "-D", unfinished.toString(), "--pwfile=$passwordFile") + INITDB)
        Files.move(unfinished, data, StandardCopyOption.ATOMIC_MOVE)
        Files.writeString(
            home.resolve("cluster.properties"),
            "# The settings initdb made the cluster in data/ with (skrymer-ai ADR 0037).\n" +
                "initdb=${INITDB.joinToString(" ")}\n",
        )
    }

    /** Refuses a `data` folder holding files but no PG_VERSION: whatever they are, they aren't the app's to delete. */
    private fun refuseWhatIsNoCluster() {
        val holds = Files.isDirectory(data) && Files.list(data).use { it.findAny().isPresent }
        if (holds || (data.exists() && !Files.isDirectory(data))) {
            throw EmbeddedPostgresException(
                "$data holds files but no PostgreSQL cluster (it has no PG_VERSION), so the app leaves it alone: " +
                    "move what is in it elsewhere",
            )
        }
    }

    /**
     * Stops a server left running on the cluster by an app that died without stopping it: its pid is
     * in postmaster.pid, alive, a `postgres` on this folder, and its parent no longer the app's Java.
     * One whose parent is a running Java is another app's, which is refused rather than stopped. A pid
     * that is gone, or now another program's, leaves a stale file, which is deleted.
     */
    private fun stopStaleServer() {
        val lock = data.resolve("postmaster.pid")
        val pid = lock.takeIf { it.exists() }?.readLines()?.firstOrNull()?.trim()?.toLongOrNull() ?: return
        val stale = ProcessHandle.of(pid).filter { it.isAlive && isServerOf(it) }.orElse(null)
        if (stale == null) {
            Files.deleteIfExists(lock)
            return
        }
        val parent = stale.parent().filter { it.isAlive }.flatMap { it.info().command() }.orElse("")
        if (parent.endsWith("/java")) {
            throw EmbeddedPostgresException("another running app's PostgreSQL (pid $pid) has the data in $data open")
        }
        stop(stale)
    }

    private fun isServerOf(process: ProcessHandle): Boolean {
        val info = process.info()
        // A binary replaced since it started, as an update replaces the app's, reads "… (deleted)" in /proc.
        return info.command().map { it.removeSuffix(DELETED).endsWith("/postgres") }.orElse(false) &&
            info.arguments().map { data.toString() in it }.orElse(false)
    }

    /**
     * Waits until [process] says in postmaster.pid that it takes connections, true then, false when it
     * exits because its port was taken, failing with its log if it exits otherwise.
     */
    private fun awaitReady(process: Process): Boolean {
        val deadline = System.nanoTime() + START_TIMEOUT.toNanos()
        val lock = data.resolve("postmaster.pid")
        while (System.nanoTime() < deadline) {
            if (!process.isAlive) {
                if (PORT_TAKEN in logTail()) return false
                throw EmbeddedPostgresException(
                    "PostgreSQL exited (${process.exitValue()}) before it was ready. " +
                        "Its log, $log, ends:\n${logTail()}",
                )
            }
            val lines = if (lock.exists()) runCatching { lock.readLines() }.getOrDefault(emptyList()) else emptyList()
            val ours = lines.size > STATUS_LINE && lines[0].trim() == process.pid().toString()
            if (ours && lines[STATUS_LINE].trim() == READY) return true
            Thread.sleep(POLL.toMillis())
        }
        stop(process.toHandle())
        throw EmbeddedPostgresException(
            "PostgreSQL wasn't ready within ${START_TIMEOUT.toSeconds()}s. Its log, $log, ends:\n${logTail()}",
        )
    }

    private fun logTail() =
        runCatching { log.readLines().takeLast(LOG_LINES).joinToString("\n") }.getOrDefault("(no log)")

    /** A running server: the process, the loopback port it listens on and the password it takes. */
    class Server(private val process: Process, val port: Int, val password: String) {
        val pid: Long get() = process.pid()
        val url: String get() = "jdbc:postgresql://$LOOPBACK:$port/$DATABASE"
        val username: String get() = USER
        val isRunning: Boolean get() = process.isAlive

        /** Stops the server with a fast shutdown: open sessions are ended, and the cluster is left consistent. */
        fun stop() = EmbeddedPostgres.stop(process.toHandle())
    }

    companion object {
        /** The address the server listens on, and the only one. */
        const val LOOPBACK = "127.0.0.1"

        /** The superuser initdb makes, whom the app connects as: the cluster is the app's alone. */
        const val USER = "app"

        /** The database initdb makes for applications' use, which the app keeps its data in. */
        const val DATABASE = "postgres"

        /** The exit code of a backend that couldn't start its database (sysexits.h's EX_UNAVAILABLE). */
        const val EXIT_UNAVAILABLE = 69

        /** The exit code of a backend whose data another major version of PostgreSQL made (EX_CONFIG). */
        const val EXIT_ANOTHER_MAJOR = 78

        /**
         * initdb's settings, explicit rather than the machine's: UTF-8, PostgreSQL's builtin C.UTF-8
         * collation, which sorts by code point and never changes with the OS's locale data, the C
         * locale for messages and formats, data checksums, and SCRAM for every connection.
         */
        val INITDB = listOf(
            "--username=$USER", "--auth=scram-sha-256", "--encoding=UTF8", "--locale=C",
            "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--data-checksums", "--no-instructions",
        )

        private val VERSION = Regex("""\(PostgreSQL\) (\d+)""")
        private const val UNFINISHED = "initdb-"
        private const val DELETED = " (deleted)"
        private const val READY = "ready"

        /** What the server logs when its port is taken (in the C locale), and how many ports it tries. */
        private const val PORT_TAKEN = "Address already in use"
        private const val PORT_ATTEMPTS = 3

        /** postmaster.pid's line saying the server's status, counting from 0. */
        private const val STATUS_LINE = 7
        private const val LOG_LINES = 20
        private const val PASSWORD_BYTES = 32
        private val POLL = Duration.ofMillis(20)

        /**
         * How long the server may take to accept connections: crash recovery after a power cut replays the
         * log. Shorter than the desktop shell's two-minute wait for health, so a slow start ends in this
         * backend's own failure, with the server's log, not the shell's.
         */
        private val START_TIMEOUT = Duration.ofSeconds(90)

        /**
         * How long a fast shutdown, then an immediate one, may take before the next step: their sum, after
         * Spring's 20s graceful phase, or after [Clusters.CONTEXT_CLOSE] at the JVM's exit, stays inside
         * the desktop shell's 50s before it kills the backend's process group (skrymer-ai ADR 0037).
         */
        val FAST_SHUTDOWN: Duration = Duration.ofSeconds(15)
        val IMMEDIATE_SHUTDOWN: Duration = Duration.ofSeconds(5)

        private fun generatedPassword(): String {
            val bytes = ByteArray(PASSWORD_BYTES).also(SecureRandom()::nextBytes)
            return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        }

        private fun freePort() = ServerSocket(0, 1, InetAddress.getByName(LOOPBACK)).use { it.localPort }

        /**
         * Stops the server [process]: SIGINT, its fast shutdown, then SIGQUIT, its immediate one, which
         * the next start recovers from, then SIGKILL. Java's destroy sends SIGTERM, a smart shutdown that
         * waits for every session to end, so the signals go through kill(1)
         * (https://www.postgresql.org/docs/current/server-shutdown.html).
         */
        internal fun stop(process: ProcessHandle) {
            for ((signal, wait) in listOf("INT" to FAST_SHUTDOWN, "QUIT" to IMMEDIATE_SHUTDOWN)) {
                if (!process.isAlive) return
                ProcessBuilder("kill", "-$signal", process.pid().toString()).start().waitFor()
                runCatching { process.onExit().get(wait.toMillis(), TimeUnit.MILLISECONDS) }
            }
            process.destroyForcibly()
        }

        /** What [command] printed, its output and errors together, failing with it when it exits other than 0. */
        private fun outputOf(command: List<String>): String {
            val process = ProcessBuilder(command).redirectErrorStream(true).start()
            val output = process.inputStream.bufferedReader().readText()
            if (process.waitFor() != 0) {
                throw EmbeddedPostgresException("${command.first()} failed (${process.exitValue()}):\n${output.trim()}")
            }
            return output
        }
    }
}

/** Why the app's database couldn't start, ending the backend with an [exitCode] the desktop shell explains. */
class EmbeddedPostgresException(
    message: String,
    private val exitCode: Int = EmbeddedPostgres.EXIT_UNAVAILABLE,
) : RuntimeException(message), ExitCodeGenerator {
    override fun getExitCode() = exitCode
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/database/EmbeddedPostgresEnvironment.kt <<'SCAFFOLD_EOF'
package com.initech.desk.database

import java.nio.file.Path
import org.springframework.boot.EnvironmentPostProcessor
import org.springframework.boot.SpringApplication
import org.springframework.core.env.ConfigurableEnvironment
import org.springframework.core.env.MapPropertySource

/**
 * Starts the app's PostgreSQL once the environment is ready, before any data source is made, and
 * points the data source at it: its cluster under `postgres` in `app.data-dir`, its binaries the
 * folder `app.postgres.binaries` names, which the desktop shell passes as APP_POSTGRES_BINARIES and
 * Gradle's bootRun and test tasks pass from the download they share (skrymer-ai ADR 0037). Spring
 * Boot runs it from META-INF/spring.factories for every context, the app's and every test's, slices
 * included. [EmbeddedPostgresContext] hands the server to the context, which stops it on close.
 */
class EmbeddedPostgresEnvironment : EnvironmentPostProcessor {
    override fun postProcessEnvironment(environment: ConfigurableEnvironment, application: SpringApplication) {
        val binaries = environment.getProperty(BINARIES)?.takeIf { it.isNotBlank() }
            ?: throw EmbeddedPostgresException(
                "$BINARIES, or APP_POSTGRES_BINARIES, names no folder of PostgreSQL's binaries: " +
                    "run the app through Gradle (bootRun, test), which downloads them, " +
                    "or the desktop shell, which passes the ones it ships",
            )
        val home = Path.of(environment.getProperty("app.data-dir", "./data"), "postgres").toAbsolutePath().normalize()
        val lease = Clusters.jvm.lease(Path.of(binaries).toAbsolutePath().normalize(), home)
        environment.propertySources.addFirst(
            MapPropertySource(
                SOURCE,
                mapOf(
                    "spring.datasource.url" to lease.server.url,
                    "spring.datasource.username" to lease.server.username,
                    "spring.datasource.password" to lease.server.password,
                    LEASE to lease,
                ),
            ),
        )
    }

    companion object {
        const val BINARIES = "app.postgres.binaries"

        /** The property source the server's connection is in, and the key its lease is kept under for the context. */
        internal const val SOURCE = "embeddedPostgres"
        internal const val LEASE = "embedded-postgres.lease"
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/database/EmbeddedPostgresContext.kt <<'SCAFFOLD_EOF'
package com.initech.desk.database

import java.util.function.Supplier
import org.springframework.beans.factory.SmartInitializingSingleton
import org.springframework.beans.factory.support.BeanDefinitionRegistry
import org.springframework.beans.factory.support.DefaultListableBeanFactory
import org.springframework.beans.factory.support.RootBeanDefinition
import org.springframework.context.ApplicationContextInitializer
import org.springframework.context.ConfigurableApplicationContext

/**
 * Hands the context the PostgreSQL [EmbeddedPostgresEnvironment] started for its environment, before
 * any bean is made: registered first, it is destroyed last, after the data source has closed its
 * connections and the web server has finished its requests, and then lets go of the server, which
 * stops once no other context of the JVM uses it. A context that fails to start lets go of it too.
 *
 * A training run of the JVM's AOT cache, `-Dspring.context.exit=onRefresh`, halts the JVM once its
 * singletons are made, running no shutdown hook, which would leave the server running with no app:
 * there it is let go of once every other bean has finished starting, before the halt.
 */
class EmbeddedPostgresContext : ApplicationContextInitializer<ConfigurableApplicationContext> {
    override fun initialize(context: ConfigurableApplicationContext) {
        val source = context.environment.propertySources.get(EmbeddedPostgresEnvironment.SOURCE) ?: return
        val lease = source.getProperty(EmbeddedPostgresEnvironment.LEASE) as? Lease ?: return
        val factory = context.beanFactory as DefaultListableBeanFactory
        lease.claim()
        factory.registerSingleton(BEAN, lease)
        factory.registerDisposableBean(BEAN, lease)
        if (context.environment.getProperty(EXIT) == ON_REFRESH) {
            // A definition, not a made singleton: only definitions are called once every singleton is made, in the
            // order they were registered. Registered by a post-processor, which runs after the configuration
            // classes' definitions are in, it is called last, after any of the app's own that use the database.
            val stop = Supplier { SmartInitializingSingleton { lease.destroy() } }
            context.addBeanFactoryPostProcessor { registry ->
                (registry as BeanDefinitionRegistry).registerBeanDefinition(
                    "$BEAN.exitOnRefresh",
                    RootBeanDefinition(SmartInitializingSingleton::class.java, stop),
                )
            }
        }
    }

    private companion object {
        const val BEAN = "embeddedPostgres"
        const val EXIT = "spring.context.exit"
        const val ON_REFRESH = "onRefresh"
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/database/Clusters.kt <<'SCAFFOLD_EOF'
package com.initech.desk.database

import java.nio.file.Path
import java.time.Duration
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import org.springframework.beans.factory.DisposableBean

/**
 * The PostgreSQL servers a JVM runs, one per cluster folder, shared by every context on it, as a test
 * run's contexts share one: each context holds a [Lease], and the server stops when the last is let
 * go. At the JVM's exit, [jvm] alone stops what is still running: it gives the contexts that took a
 * lease [CONTEXT_CLOSE] to close, each stopping its server after its data source, in Spring's order,
 * then stops every server still running, whether started or still starting, so none outlives the app.
 */
internal class Clusters {
    private val running = mutableMapOf<Path, Shared>()

    /** Every server process spawned and not yet exited, taken without the lock, which a start holds while it waits. */
    private val spawned = ConcurrentHashMap.newKeySet<ProcessHandle>()

    /** The leases contexts have taken and not yet let go of. */
    private val claims = AtomicInteger()

    /** A lease on the server of the cluster in [home], started from [binaries] when none runs. */
    @Synchronized
    fun lease(binaries: Path, home: Path): Lease {
        val shared = running[home]?.takeIf { it.server.isRunning }
            ?: Shared(EmbeddedPostgres(binaries, home, spawned = ::track).start()).also { running[home] = it }
        shared.leases++
        return Lease(this, shared, home)
    }

    private fun track(process: ProcessHandle) {
        spawned += process
        process.onExit().thenRun { spawned -= process }
    }

    fun claim() {
        claims.incrementAndGet()
    }

    fun release(home: Path, shared: Shared, claimed: Boolean) {
        synchronized(this) {
            shared.leases--
            if (shared.leases == 0) {
                running.remove(home, shared)
                shared.server.stop()
            }
        }
        // Counted down once the server has stopped, so the exit never stops it under the context.
        if (claimed) claims.decrementAndGet()
    }

    /**
     * What the JVM's exit does: waits up to [wait] for every lease a context took to be let go of,
     * then stops every server still running, together.
     */
    fun stopAtExit(wait: Duration = CONTEXT_CLOSE) {
        val deadline = System.nanoTime() + wait.toNanos()
        while (claims.get() > 0 && System.nanoTime() < deadline) Thread.sleep(POLL.toMillis())
        spawned.toList().parallelStream().forEach(EmbeddedPostgres::stop)
    }

    class Shared(val server: EmbeddedPostgres.Server) {
        var leases = 0
    }

    companion object {
        /**
         * How long the exit waits for the contexts to close: Spring's 20s graceful phase
         * (spring.lifecycle.timeout-per-shutdown-phase) and the rest of the close (skrymer-ai ADR 0037).
         */
        val CONTEXT_CLOSE: Duration = Duration.ofSeconds(25)
        private val POLL = Duration.ofMillis(20)

        /** This JVM's servers, stopped by its shutdown hook. */
        val jvm = Clusters().also { clusters ->
            Runtime.getRuntime().addShutdownHook(Thread({ clusters.stopAtExit() }, "embedded-postgres-shutdown"))
        }
    }
}

/** A context's hold on its PostgreSQL server, let go when the context is destroyed. */
class Lease internal constructor(
    private val clusters: Clusters,
    private val shared: Clusters.Shared,
    private val home: Path,
) : DisposableBean {
    private var claimed = false
    private var released = false

    val server: EmbeddedPostgres.Server get() = shared.server

    /** Marks the lease a context's, which lets go of it when it closes, in Spring's order. */
    @Synchronized
    internal fun claim() {
        if (claimed || released) return
        claimed = true
        clusters.claim()
    }

    @Synchronized
    override fun destroy() {
        if (released) return
        released = true
        clusters.release(home, shared, claimed)
    }

    override fun toString() = "the PostgreSQL server on port ${shared.server.port}"
}
SCAFFOLD_EOF
cat > backend/src/test/resources/test-data.properties <<'SCAFFOLD_EOF'
# The tests' data directory, which only the test classpath has: application.properties imports it, so
# every runner of the tests keeps its PostgreSQL clusters under build/, never the app's data. Gradle's
# test task gives each of its runs a folder of its own instead, in app.data-dir.
app.data-dir=build/test-data/default
SCAFFOLD_EOF
cat > backend/src/test/resources/test-local-api.properties <<'SCAFFOLD_EOF'
# The local API's tokens in every test context, which only the test classpath has: application.properties
# imports it, and LocalCaller.kt's localCaller() sends them (skrymer-ai ADR 0034).
app.local-api.ui-token=test-ui-token
app.local-api.shell-token=test-shell-token
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/greeting/api/GreetingControllerTest.kt <<'SCAFFOLD_EOF'
package com.initech.desk.greeting.api

import com.initech.desk.localapi.localCaller
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.test.web.servlet.assertj.MockMvcTester

/** The example endpoint, `GET /api/greetings`, which the UI and scripts call (skrymer-ai ADR 0036). */
@SpringBootTest
@AutoConfigureMockMvc
class GreetingControllerTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Test
    fun `the endpoint greets the name it is given`() {
        // Given a name

        // When the UI asks for its greeting
        val result = mvc.get().uri("/api/greetings").param("name", "Ada").with(localCaller()).exchange()

        // Then the greeting comes back
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, Ada!"}""")
    }

    @Test
    fun `the endpoint greets the world when no name is given`() {
        // Given no name

        // When the UI asks for a greeting
        val result = mvc.get().uri("/api/greetings").with(localCaller()).exchange()

        // Then the world is greeted
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, world!"}""")
    }
}
SCAFFOLD_EOF
cat > backend/src/test/kotlin/com/initech/desk/localapi/LocalCaller.kt <<'SCAFFOLD_EOF'
package com.initech.desk.localapi

import org.springframework.http.HttpHeaders
import org.springframework.test.web.servlet.request.RequestPostProcessor

/** The UI's token in every test context, from test-local-api.properties, which only the test classpath has. */
const val TEST_UI_TOKEN = "test-ui-token"

/** The shell's own token in every test context, which alone manages the API key. */
const val TEST_SHELL_TOKEN = "test-shell-token"

/** The loopback port a test's requests arrive on, as the backend's socket would take them. */
const val TEST_PORT = 47123

/**
 * A MockMvc request as the local API's guards accept it (skrymer-ai ADR 0034): arriving on the
 * loopback port, for 127.0.0.1 on it, with [token] as its bearer credential, the UI's unless told
 * otherwise, and none when [token] is null. Every endpoint's test sends its requests through this:
 * `mvc.get().uri("/api/orders").with(localCaller())`. A test answered 421 or 401 is missing it;
 * never loosen the guards, `permitAll` a path or mock the filter away to make a test pass.
 */
fun localCaller(token: String? = TEST_UI_TOKEN, host: String = "127.0.0.1:$TEST_PORT") =
    RequestPostProcessor { request ->
        request.localPort = TEST_PORT
        request.addHeader(HttpHeaders.HOST, host)
        if (token != null) request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer $token")
        request
    }
SCAFFOLD_EOF
cat > desktop/README.md <<'SCAFFOLD_EOF'
# The desktop shell

Electron around the React SPA in `../frontend`, with the Spring Boot backend in `../backend` as its child process (skrymer-ai ADR 0031).

## Running it

- `just up` runs the SPA's Vite dev server, the backend under bootRun, and this shell attached to both.
- `just desktop-built` builds and packages every part, then runs the packaged app as it ships: the shell spawns the backend on the bundled runtime and stops it on quit.
- `pnpm test` runs the unit tests; `pnpm test:e2e` packages the app and drives it with Playwright, under `xvfb-run` on a Linux machine with no display.
- `DESKTOP_E2E_EXECUTABLE=<executable> pnpm test:e2e` drives another packaged app, such as an installed one, as it is: nothing is built, a link to the executable is followed to find its resources, and no test changes the app's files, so a read-only install works. The crash test runs on a copy of the backend in its own temporary folder.
- `pnpm package` packages the app into `dist/linux-unpacked`, then builds the AppImage and the deb from it in `dist/` (see below). `--dir` stops at the packed app; `--prepackaged` builds the installers alone, from the app `pnpm test:e2e` packed.
- `pnpm smoke` drives the end-to-end tests against the AppImage, extracted, and the deb: installed on CI, where sudo asks no password, else extracted. Its arguments go to Playwright, such as `--grep`.
- After `pnpm package --dir`, `pnpm startup` times the backend's start with the AOT cache, demanded with `-XX:AOTMode=on` so a rejected cache fails, and without.
- The app is packaged for Linux only. Elsewhere, such as on a developer's Mac, `just desktop-built` and `pnpm test:e2e` run the unpackaged built app, spawning the backend's jar on the JDK in `JAVA_HOME` or on the PATH, and say so; the tests of the bundled runtime are skipped there, and `pnpm startup` refuses.

## The packaged app

The packaged app needs no Java on the machine (skrymer-ai ADR 0032). `pnpm package` builds the SPA, the boot jar and the shell, then `scripts/bundle.ts` stages `bundle/`, and electron-builder (`electron-builder.yml`) copies it into the app's resources:

| In `resources/` | What it is                                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime/`      | A Java 25 runtime, jlinked from Temurin to the modules jdeps finds the backend needs, plus a floor of modules it misses (`FLOOR` in `scripts/runtime.ts`). |
| `backend/`      | The boot jar extracted: `app.jar`, its libraries in `lib/`, and `app.aot`, the JVM AOT cache.                                                              |
| `frontend/`     | The built SPA, which app:// serves.                                                                                                                        |
| `postgres/`     | The PostgreSQL the backend runs its database from: the server, `initdb`, `pg_dump` and `pg_restore`, their libraries, and their licences (see below).      |

electron-builder's `afterPack` hook, `scripts/after-pack.ts`, trains `app.aot` inside the packed app, on the bundled runtime, then starts the app on it with `-XX:AOTMode=on`, failing the build if the cache can't be used. The packaged shell runs `resources/runtime/bin/java -XX:AOTCache=resources/backend/app.aot -jar resources/backend/app.jar`, never `JAVA_HOME` or the PATH, and starts without the cache, only slower, if it is missing. A missing runtime or jar shows the failure window, saying to reinstall; a runtime that is there but can't be run says to reinstall or check it is executable, and a missing jar `DESKTOP_BACKEND_JAR` named names the variable.

The runtime is linked from JDK 25 only: JDK 26's jlinked runtime can't load its own AOT cache. A library that needs a JDK module only by reflection fails at runtime with a `ClassNotFoundException` or `NoClassDefFoundError` for a `java.*` or `jdk.*` class; add that module to `FLOOR`, saying why. The floor already holds the modules found only through a service, which jdeps never names: `jdk.localedata`, for dates and numbers in the user's language, and `jdk.charsets`.

## The installers

`pnpm package` builds two, named for the version in `package.json`:

- **The AppImage**, `dist/<productName>-<version>.AppImage`, runs on any Linux once it is executable: `chmod +x shop-0.1.0.AppImage && ./shop-0.1.0.AppImage`. Its runtime is the static one (`toolsets` in `electron-builder.yml`), so libfuse2 isn't needed, only FUSE itself. Where AppArmor restricts unprivileged user namespaces (Ubuntu 24.04), the AppImage's launcher finds Chromium's sandbox can't start and runs the app with `--no-sandbox`: it runs, unsandboxed. Install the deb to keep the sandbox there.
- **The deb**, `dist/<name>_<version>_amd64.deb`, for Debian and Ubuntu: `sudo apt install ./shop-desktop_0.1.0_amd64.deb`. It installs the app in `/opt/<productName>/`, links it onto the PATH, and, where AppArmor is there, an AppArmor profile that lets its sandbox start. `sudo apt remove shop-desktop` uninstalls it. Its description, author and homepage come from `package.json`: set the author's email if the wizard left `set-your-email@example.com`.

The AOT cache is trained in `dist/linux-unpacked` and holds the jars' modification times, which the JVM checks before using it. The installers are built from that folder, the AppImage's files hard-linked into its stage so they keep their times (`scripts/installers.ts`); `pnpm smoke` proves each still starts with the cache.

## Cutting a release

The `skrymer-ai release` workflow (`.github/workflows/skrymer-ai.release.yml`, which setup writes) builds both installers on a `v` tag and attaches them to a GitHub release:

1. Bump `version` in `package.json` (say to `0.2.0`), commit and push.
2. Tag that commit `v0.2.0`, and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.

The workflow fails if the tag isn't the version with a `v` before it. In a repo holding more than this project, setup writes it as `skrymer-ai-<folder>.release.yml`, and the tag carries the folder's slug and a slash first: `apps__desktop/v0.2.0` for a project in `apps/desktop`. Run it by hand (Actions, `skrymer-ai release`, Run workflow) to build the installers as artifacts without releasing them. The installers aren't signed and the app doesn't update itself yet.

## How the shell finds the backend

The renderer calls the backend at the relative `/api`. In dev, Vite's proxy forwards it; in the built app, the shell serves the SPA from `app://app` and forwards `/api/*` to `http://127.0.0.1:<port>/api/*`. The port is in `src/main/port.ts`, and the backend binds `127.0.0.1` only.

The environment overrides each setting:

| Variable               | Default                                                                             | What it sets                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DESKTOP_BACKEND`      | `spawn`                                                                             | `attach` connects to a backend already running (what `pnpm dev` sets); `spawn` starts `java -jar` and stops it on quit. A built app always spawns. |
| `DESKTOP_DEV_URL`      | `http://localhost:5173`                                                             | The SPA's dev server, in attach mode.                                                                                                              |
| `DESKTOP_BACKEND_PORT` | `src/main/port.ts`                                                                  | The backend's port on 127.0.0.1.                                                                                                                   |
| `DESKTOP_DATA_DIR`     | `<userData>/data`                                                                   | The folder of the backend's data: its PostgreSQL cluster, in `postgres/`.                                                                          |
| `DESKTOP_POSTGRES_DIR` | `../backend/build/postgresql`, or `resources/postgres` packaged                     | The PostgreSQL binaries the backend runs its database from.                                                                                        |
| `DESKTOP_BACKEND_JAR`  | `../backend/build/libs` (its boot jar), or `resources/backend/app.jar` packaged     | The jar spawn mode runs. A packaged app runs another jar without the AOT cache, which was trained on its own.                                      |
| `DESKTOP_FRONTEND_DIR` | `../frontend/dist`, or `resources/frontend` packaged                                | The built SPA app:// serves.                                                                                                                       |
| `JAVA_HOME`            | `java` on the PATH                                                                  | The JDK spawn mode runs the jar on, unpackaged. A packaged app ignores it, and runs `resources/runtime/bin/java`.                                  |
| `DESKTOP_LOG_DIR`      | Electron's logs folder: `~/Library/Logs/<app>` on macOS, `<userData>/logs` on Linux | Where `backend.log` and `desktop.log` go.                                                                                                          |

## Who may call the API

Binding to `127.0.0.1` keeps the network out, but not the browser's pages or the other programs on this computer, so the backend checks every request itself (`backend/src/main/kotlin/<package>/localapi/`, skrymer-ai ADR 0034):

- **Host.** A request must be for `127.0.0.1:<port>` or `localhost:<port>`; any other is answered `421 Misdirected Request`. A web page that rebinds its own DNS name to `127.0.0.1` still sends its own name, so this is what stops DNS rebinding.
- **Origin.** A request naming an origin must come from `app://app` (or, under the dev profile, the Vite dev server); any other, a preflight included, is answered `403`. Scripts send no origin. There is no CORS configuration: no page of another origin may call the API.
- **A credential.** Every `/api` path, health included, needs `Authorization: Bearer <credential>`: one of the shell's tokens or the API key, else `401`. A new endpoint is protected without a line of configuration.

The shell makes two new 256-bit tokens each time it spawns the backend and passes them in the backend's environment (`APP_LOCALAPI_UITOKEN`, `APP_LOCALAPI_SHELLTOKEN`), never on the command line, where `ps` shows it. Environment variables outrank every properties file, so no profile can replace them, and the shell passes on no `SPRING_*` variable. It adds the **UI token** to each `/api` call it forwards for the renderer, which never sees it. The **shell token** goes only on the main process's own calls, and only it reaches the API key's endpoints (`/api/auth/**`), which the shell never forwards either.

The backend's tests send their requests through `localCaller()` (`backend/src/test/kotlin/<package>/localapi/LocalCaller.kt`), which gives them the loopback Host and a test token. A test answered `421` or `401` is missing it; never loosen the checks to make one pass.

In dev the tokens are fixed and no secret: the SPA's Vite proxy adds `dev-ui-token-not-a-secret`, the shell sends `dev-shell-token-not-a-secret` for its own calls in attach mode, and only the backend's dev profile (`backend/src/main/resources/config/application-dev.properties`) accepts them, so `just up` works as before. A packaged backend never runs the dev profile, and its jar leaves the file out. Attached to a backend on another port, or a Vite server on another origin, change the profile, the proxy and `DESKTOP_DEV_URL` together.

The **API key** is for scripts and other programs. There's none until you make one, so the API is closed to them by default: choose **Settings ▸ API key…**, then **Generate**. The key is shown once, there; **Copy** puts it on the clipboard. The backend keeps only its SHA-256 and its first 12 characters, which the window shows afterwards to name it. **Regenerate** asks you to confirm, then replaces it, and the old key stops working at once. A script calls the API with it:

```sh
curl -H "Authorization: Bearer $API_KEY" http://127.0.0.1:<port>/api/actuator/health
```

or, from Node:

```js
const response = await fetch("http://127.0.0.1:<port>/api/actuator/health", {
  headers: { Authorization: `Bearer ${process.env.API_KEY}` },
})
console.log(response.status, await response.json())
```

Never `permitAll` a path, add a CORS configuration, or widen the hosts and origins the backend accepts: a new client brings the key.

## Letting an AI agent call the app

Beside REST, the backend serves [MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at `/mcp` over streamable HTTP, the 2025-11-25 revision's transport, which newer clients fall back to, so an agent such as Claude Code can call the app's tools while it runs (skrymer-ai ADR 0036). Only the API key reaches it, behind the same Host and Origin checks: the shell's tokens are refused, and the shell forwards nothing outside `/api`, so the renderer never calls it. Generate a key in **Settings ▸ API key…**, then add the server to Claude Code, with the port from `src/main/port.ts`:

```sh
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <key>"
```

The app must be running for the agent to reach it. Regenerating the key closes the agents' open sessions, and the old key is refused from then on. `claude mcp add` refuses a name it already has and has no option to overwrite it, so remove the server and add it again with the new key (pass `--scope` to both if you added it with one, [Claude Code's MCP docs](https://code.claude.com/docs/en/mcp)):

```sh
claude mcp remove <name>
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <new key>"
```

The example tool, `greet`, calls the same service as `GET /api/greetings` (`backend/src/main/kotlin/<package>/greeting/`). A new tool is an `@McpTool` method on a component beside the REST controllers, calling the same service, never a second way into the domain. There is no stdio server: an agent would start a second backend, and two backends would open the same data.

## The database

The backend keeps its data in PostgreSQL 18, which it runs itself: no server to install, and no container (skrymer-ai ADR 0037). As it starts, before any connection, it starts `postgres` as its own child process, from the binaries in `resources/postgres` (`DESKTOP_POSTGRES_DIR`), on the cluster in `<data folder>/postgres/data`, made with `initdb` on the first start. The server listens on `127.0.0.1` alone, on a free port, with no Unix socket, and every connection needs the password generated with the cluster, in `<data folder>/postgres/password`, which only you can read. The backend stops it with a fast shutdown once its connections have closed, and the shell sends whatever is left of the backend's processes `SIGTERM` once Java has exited, so a crashed backend leaves no server running. A server a crash left behind is stopped on the next start; one another running copy of the app serves is refused.

- **Never `pg_ctl`.** It starts a server of its own that outlives the app. The backend starts `postgres` itself, and its log of the current run is `<data folder>/postgres/postgres.log`.
- **Linux on glibc 2.36 or newer**, such as Debian 12, Ubuntu 24.04 or Fedora 37: the binaries are [theseus-rs's portable build](https://github.com/theseus-rs/postgresql-binaries), made on Debian 12, and the shell says so before it starts on an older one.
- **Another major version.** A cluster an app on another major version of PostgreSQL made can't be read, so the backend refuses it, and the failure window says so; the data is left as it was.
- **Backup and restore** aren't there yet: they come through `pg_dump` and `pg_restore`, which the app ships for them. Until then, quit the app and copy the data folder.
- **Licences.** `resources/postgres` holds PostgreSQL's `COPYRIGHT`, the build's `LICENSE`, and the Debian copyright files of the libraries it ships in `dependency-notices/`. The build leaves out `psql`, which links GNU readline, and PL/Python, which loads libpython.

The backend is built, run and tested on x86_64 Linux alone: the binaries are built for nothing else, and the build says so elsewhere. The backend's build downloads the binaries once into Gradle's cache, checked against their pinned SHA-256, into `backend/build/postgresql`, which bootRun, the tests and jOOQ's code generation run from too.

## When something goes wrong

A splash shows until the backend is healthy. If it can't start (its port is taken, Java or its jar is missing, its database can't start or its data is another major version's, it exits, or it isn't healthy within two minutes) or it stops later, the shell shows its failure window: the reason, what to do about it, the backend's last log lines, the full log's path, and Restart and Quit. Restart starts the backend again behind the splash; nothing restarts on its own.
The backend's output goes to `backend.log`, and the shell's own events to `desktop.log`, both in the log folder above. Each file is moved aside once it reaches 5 MB, as `.1` and `.2`, so three of each are kept. Writes are held for at most 250 ms and flushed when the shell quits or crashes. In attach mode the backend's output stays in the `just up` terminal, and the failure window says so.

The failure page runs no script. Its preload wires the two buttons to two IPC messages, and the main process acts on one only when it comes from the failure window, at its own `app://failure` origin. The API key window is built the same way, at `app://api-key`.

## The sandbox

Every window is sandboxed, context-isolated, without Node, under a Content Security Policy of its own origin only. On a Linux machine where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 on) and Electron's `chrome-sandbox` isn't setuid root, Chromium's sandbox can't start, so the scripts pass `--no-sandbox` there, never on CI, whose job lifts the restriction instead.
SCAFFOLD_EOF
cat > backend/src/main/resources/db/migration/V2__orders.sql <<'SCAFFOLD_EOF'
CREATE TABLE orders (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer    TEXT           NOT NULL,
    total       NUMERIC(12, 2) NOT NULL,
    placed_at   TIMESTAMPTZ    NOT NULL DEFAULT now()
);
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/orders/service/OrderStore.kt <<'SCAFFOLD_EOF'
package com.initech.desk.orders.service

import java.math.BigDecimal

/** Where orders are kept. */
interface OrderStore {
    /** Each customer's orders' total, by customer. */
    fun totalsByCustomer(): Map<String, BigDecimal>
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/orders/persistence/JooqOrderStore.kt <<'SCAFFOLD_EOF'
package com.initech.desk.orders.persistence

import com.initech.desk.jooq.tables.references.ORDERS
import com.initech.desk.orders.service.OrderStore
import java.math.BigDecimal
import org.jooq.DSLContext
import org.jooq.impl.DSL.sum
import org.springframework.stereotype.Repository

/** The orders in PostgreSQL's orders table. */
@Repository
class JooqOrderStore(private val dsl: DSLContext) : OrderStore {
    override fun totalsByCustomer(): Map<String, BigDecimal> =
        dsl.select(ORDERS.CUSTOMER, sum(ORDERS.TOTAL)).from(ORDERS).groupBy(ORDERS.CUSTOMER)
            .fetch().associate { it.value1()!! to it.value2()!! }
}
SCAFFOLD_EOF
cat > CLAUDE.md <<'SCAFFOLD_EOF'
# Initech

A desktop app: the React SPA in frontend/, the Spring Boot backend in backend/, and the Electron shell in desktop/.
SCAFFOLD_EOF
