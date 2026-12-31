#!/usr/bin/env bash
# Initech's desktop app on embedded PostgreSQL, as the desktop pack scaffolds it: the Spring Boot
# backend in backend/ with its build, its database package starting PostgreSQL from the binaries the
# app ships, its backup package backing up and restoring through the bundled pg_dump and pg_restore,
# its local API's test caller and an example test, an orders module whose store sums each customer's
# orders through jOOQ, and the shell's README. Nothing is installed, and the binaries aren't
# downloaded.
set -euo pipefail
mkdir -p backend \
  backend/src/main/kotlin/com/initech/desk/backup \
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
	url = "https://github.com/theseus-rs/postgresql-binaries/releases/download/18.7.0/postgresql-18.7.0-x86_64-unknown-linux-gnu.tar.gz"
	sha256 = "53ca01952cb581145e4fb16b6b3b675da345a82879f350707b9f65863a0642f4"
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
	url = "https://github.com/theseus-rs/postgresql-binaries/releases/download/17.12.0/postgresql-17.12.0-x86_64-unknown-linux-gnu.tar.gz"
	sha256 = "af316b6e42266ec0a153bdc9194e0b1b5f12c9ce4f0b13d9a96dfca77d9aaecc"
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
// cluster under build/, started from the same binaries with no container, into src/generated/jooq, which is
// committed: run generateJooqClasses after a migration and commit what changes. The check and CI regenerate it
// and fail on a difference (skrymer-ai ADR 0030).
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
	// jOOQ stamps each class with a hash of its whole configuration, which holds the codegen database's URL and
	// this machine's paths: each run drops it, so the classes change only with the migrations (skrymer-ai ADR 0030).
	val generated = jooqSources.asFile
	doLast {
		val hash = Regex(""",\n[ \t]*"configuration hash:[^"]*"(?=[,\n])""")
		generated.walk().filter { it.isFile && it.extension == "kt" }.forEach { file ->
			val text = file.readText()
			val stable = text.replace(hash, "")
			// A layout the pattern misses would bring the hash back silently, so it fails here instead.
			if ("\"configuration hash:" in stable) throw GradleException("jOOQ's configuration hash is still in $file")
			if (stable != text) file.writeText(stable)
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
# test-local-api.properties, only on the test classpath too, gives the tests the local API's tokens and a free
# port: imported, it outranks the fixed server.port here, though not classpath:/config/ or a profile's file.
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
# A restore swaps the restored database in for the live one by renaming them, which PostgreSQL refuses
# while anyone is connected, so it suspends the pool meanwhile: a request then waits for a connection,
# with no timeout, rather than failing; HikariCP refuses to suspend unless this is set
# (https://github.com/brettwooldridge/HikariCP, allowPoolSuspension; skrymer-ai ADR 0039).
spring.datasource.hikari.allow-pool-suspension=true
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
# The OpenAPI document the tests generate, committed as openapi.json (skrymer-ai ADR 0040), says the responses
# are JSON rather than */*. springdoc is on the tests' classpath alone, so the running app serves no document.
springdoc.default-produces-media-type=application/json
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

import java.lang.ProcessBuilder.Redirect
import java.net.InetAddress
import java.net.ServerSocket
import java.io.IOException
import java.nio.channels.FileChannel
import java.nio.file.FileSystemException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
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
 * [home] holds the cluster (`data`), its `password`, the settings initdb made it with and the major
 * it is (`cluster.properties`), the server's log of its current run (`postgres.log`), a copy of the
 * bundled server in `runtime/<major>`, which a later version of the app, on a newer major, reads the
 * cluster with to upgrade it ([ClusterUpgrade], skrymer-ai ADR 0038), and the `lock` one backend at a
 * time holds while it runs on them, and, while a restore swaps a database in, its `restore-swap`
 * marker ([AppDatabase], skrymer-ai ADR 0039). The server's port is one of [ports], and each process is handed
 * to [spawned] the moment it exists, before it is ready, so the JVM's exit can stop a server that is
 * still starting. The tests tune the rest through [options].
 */
class EmbeddedPostgres(
    private val binaries: Path,
    internal val home: Path,
    private val ports: () -> Int = { freePort() },
    private val spawned: (ProcessHandle) -> Unit = {},
    internal val options: Options = Options(),
) {
    val data: Path = home.resolve("data")
    private val passwordFile = home.resolve("password")
    private val log = home.resolve("postgres.log")
    internal val properties = ClusterProperties(home.resolve("cluster.properties"))
    internal val runtimes = Runtimes(binaries, home, properties, options.freeSpace)

    /**
     * What a start may be tuned with, the tests' alone but [tell]: the disk's [freeSpace]; the
     * [checkpoint] told of each stage an upgrade reaches, which the tests stop it at; where the
     * upgrade's lines for the desktop shell go, [tell], the backend's output, every [heartbeat]
     * while it upgrades; how long pg_dump and pg_restore may make no progress, [stall], and how long
     * initdb may take, [initdbLimit], before they are stopped.
     */
    data class Options(
        val freeSpace: (Path) -> Long = { Files.getFileStore(it).usableSpace },
        val checkpoint: (UpgradeStage, Server?) -> Unit = { _, _ -> },
        val tell: (String) -> Unit = { line -> println(line).also { System.out.flush() } },
        val heartbeat: Duration = HEARTBEAT,
        val stall: Duration = STALL,
        val initdbLimit: Duration = INITDB_LIMIT,
    )

    /**
     * Starts the server, making the cluster first when there is none, and upgrading it first when an
     * older major made it, and returns it once it accepts connections, holding [home]'s lock until it
     * stops. A port something else bound between being picked and the server binding it is given up
     * for a fresh one, a few times. A restore's swap an app died in is finished on it before it is
     * returned ([AppDatabase.finishInterruptedSwap]). Once the app is fully up ([Server.ready]), a
     * start that upgraded nothing deletes what an earlier upgrade kept.
     */
    fun start(): Server {
        val postgres = binary("postgres")
        val version = Tools.outputOf(listOf(postgres.toString(), "--version")).trim()
        val bundled = VERSION.find(version)?.groupValues?.get(1)?.toInt()
            ?: throw EmbeddedPostgresException("$postgres --version answered: $version, which names no version")
        Files.createDirectories(home)
        val lock = lock()
        return runCatching {
            val upgrade = ClusterUpgrade(this, home)
            var upgraded = upgrade.finishInterrupted(bundled)
            if (data.resolve("PG_VERSION").exists()) {
                val made = madeBy()
                if (made == null || made > bundled) refuseAnotherMajor(made, bundled)
                if (made < bundled) {
                    upgrade.upgrade(made, bundled)
                    upgraded = true
                }
            } else {
                initialize(bundled)
            }
            runtimes.keep(bundled, version)
            stopStaleServer(data)
            spawn(postgres, data, log, readPassword()).also { server ->
                server.holds(lock) { if (!upgraded) upgrade.deleteWhatWasKept(bundled) }
                runCatching { AppDatabase(this, server).finishInterruptedSwap() }
                    .onFailure { failure -> server.stop().also { throw failure } }
            }
        }.onFailure { lock.close() }.getOrThrow()
    }

    /**
     * Takes [home]'s lock, which one backend at a time holds while it runs on the data, so a second,
     * of another app or of this one, never touches the data the first runs on: refused, it says so.
     * The operating system lets go of it when the backend exits, however it ends. A start in this JVM
     * on data it holds already is refused before any channel to the file is opened: closing one would
     * let go of the JVM's lock on it, as POSIX locks are the process's
     * (https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/nio/channels/FileLock.html).
     */
    private fun lock(): AutoCloseable {
        val inUse = EmbeddedPostgresException(
            "another running app has the app's data in $home open: close it, then start this one again. " +
                "The data is untouched",
            EXIT_IN_USE,
        )
        if (!HELD.add(home)) throw inUse
        val channel = FileChannel.open(home.resolve(LOCK), StandardOpenOption.CREATE, StandardOpenOption.WRITE)
        val release = AutoCloseable {
            channel.close()
            HELD.remove(home)
        }
        if (channel.tryLock() == null) {
            release.close()
            throw inUse
        }
        return release
    }

    /** The major PG_VERSION says made the cluster in [data], or null when it names none, as before PostgreSQL 10's. */
    internal fun madeBy(cluster: Path = data): Int? = cluster.resolve("PG_VERSION").readText().trim().toIntOrNull()

    /**
     * Spawns [postgres] on the cluster in [cluster], its output in [output], appended to it when
     * [append], with the [settings] given beside the loopback's, and returns it once it is ready.
     */
    internal fun spawn(
        postgres: Path,
        cluster: Path,
        output: Path,
        password: String,
        settings: List<String> = emptyList(),
        append: Boolean = false,
    ): Server {
        repeat(PORT_ATTEMPTS) {
            val port = ports()
            val from = if (output.exists()) Files.size(output) else 0L
            val process = ProcessBuilder(
                listOf(
                    postgres.toString(), "-D", cluster.toString(), "-p", port.toString(),
                    "-c", "listen_addresses=$LOOPBACK", "-c", "unix_socket_directories=",
                ) + settings.flatMap { listOf("-c", it) },
            ).redirectErrorStream(true)
                .redirectOutput(if (append) Redirect.appendTo(output.toFile()) else Redirect.to(output.toFile()))
                .start()
            spawned(process.toHandle())
            if (awaitReady(process, cluster, output, if (append) from else 0L)) {
                return Server(process, port, password)
            }
        }
        throw EmbeddedPostgresException(
            "PostgreSQL found each of the $PORT_ATTEMPTS ports it was given taken. Its log, $output, ends:\n" +
                Tools.tail(output),
        )
    }

    /** The cluster's password, read before the server starts, so a missing one starts no server. */
    internal fun readPassword(): String =
        runCatching { passwordFile.readText().trim() }.getOrNull()?.takeIf { it.isNotEmpty() }
            ?: throw EmbeddedPostgresException(
                "the app's data in $data has no password in $passwordFile, so nothing can connect to it",
            )

    /** The binary [name] in the bundle, refused when it is missing or can't be run. */
    internal fun binary(name: String): Path {
        val file = binaries.resolve("bin").resolve(name)
        if (!Files.isExecutable(file)) {
            throw EmbeddedPostgresException(
                "the bundled PostgreSQL has no runnable $file: " +
                    "reinstall the app, or run it through Gradle, which downloads it",
            )
        }
        return file
    }

    /**
     * Runs the bundled [tool] against [server] as [user], whose password reaches it from [passfile]
     * alone, never its command line, its output added to [output], for as long as it makes progress
     * (skrymer-ai ADR 0038): what [written] reads of the files it writes grows, [output] grows, or its
     * session on the server is busy, as when it validates a foreign key. One that makes none for
     * [Options.stall] is stopped; one that exits other than 0 fails with [ToolFailed].
     */
    internal fun runTool(
        tool: String,
        server: Server,
        user: String,
        passfile: Path,
        output: Path,
        arguments: List<String>,
        environment: Map<String, String> = emptyMap(),
        written: () -> Any,
    ) {
        val connection = listOf("--host=$LOOPBACK", "--port=${server.port}", "--username=$user", "--no-password")
        val command = listOf(binary(tool).toString()) + connection + arguments
        java.sql.DriverManager.getConnection(server.url, server.username, server.password).use { watch ->
            var busy = 0L
            val progress = {
                if (Tools.busyIn(watch, tool)) busy++
                listOf(written(), Tools.sizeOf(output), busy)
            }
            Tools.runLogged(
                command,
                output,
                environment + ("PGPASSFILE" to "$passfile"),
                Tools.Limit.WhileProgressing(options.stall, progress),
            )
        }
    }

    /**
     * Refuses a cluster made by a newer major version than the [bundled] one, as an app downgraded
     * finds its data, or by one PG_VERSION doesn't name: its files are that major's format, which this
     * server can't read, and only an older cluster can be upgraded.
     */
    private fun refuseAnotherMajor(made: Int?, bundled: Int): Nothing {
        val which = made?.let { "PostgreSQL $it" } ?: "a PostgreSQL older than 10"
        throw EmbeddedPostgresException(
            "the app's data in $data was made by $which, but this version of the app runs PostgreSQL $bundled, " +
                "which can't read it: run the version of the app that made it. The data is untouched",
            EXIT_ANOTHER_MAJOR,
        )
    }

    /**
     * Makes the cluster with the settings in [INITDB], into a folder beside `data` that is moved into
     * place once initdb has finished, so a cluster initdb left half made is never taken for one. Its
     * password is the one in [passwordFile], generated only when there is none, so a password is
     * never lost. A `data` folder holding files but no cluster is refused before anything is touched.
     */
    private fun initialize(major: Int) {
        refuseWhatIsNoCluster()
        Files.list(home).use { entries ->
            entries.filter { it.fileName.toString().startsWith(UNFINISHED) }
                .forEach { it.toFile().deleteRecursively() }
        }
        Files.deleteIfExists(data)
        if (runCatching { passwordFile.readText() }.getOrDefault("").isBlank()) {
            writeSecret(passwordFile, generatedPassword())
        }
        makeCluster(data, INITDB, log)
        properties.write(mapOf("initdb" to INITDB.joinToString(" "), "major" to "$major"))
    }

    /**
     * Makes a cluster in [cluster] with initdb's [settings] and the cluster's password, into a folder
     * beside it that is moved into place once initdb has finished, its output added to [output].
     * initdb that hasn't finished within [Options.initdbLimit] is stopped.
     */
    internal fun makeCluster(cluster: Path, settings: List<String>, output: Path) {
        val unfinished = cluster.resolveSibling("$UNFINISHED${System.nanoTime()}")
        val command = listOf(binary("initdb").toString(), "-D", unfinished.toString(), "--pwfile=$passwordFile") +
            settings
        Tools.runLogged(command, output, limit = Tools.Limit.Within(options.initdbLimit))
        Files.move(unfinished, cluster, StandardCopyOption.ATOMIC_MOVE)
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
     * A running server: the process, the loopback port it listens on and the password it takes. The
     * app's own holds the lock on its data until it stops.
     */
    class Server internal constructor(private val process: Process, val port: Int, val password: String) {
        val pid: Long get() = process.pid()
        val url: String get() = "jdbc:postgresql://$LOOPBACK:$port/$DATABASE"
        val username: String get() = USER
        val isRunning: Boolean get() = process.isAlive
        private var lock: AutoCloseable? = null
        private var whenReady: () -> Unit = {}

        internal fun holds(lock: AutoCloseable, whenReady: () -> Unit) {
            this.lock = lock
            this.whenReady = whenReady
        }

        /**
         * Tells the server the app is fully up on it, its migrations run, which [EmbeddedPostgresContext]
         * does on Spring's ApplicationReadyEvent: once it is, what an earlier upgrade kept is deleted.
         */
        @Synchronized
        fun ready() {
            val action = whenReady
            whenReady = {}
            // The app is up and stays so: what couldn't be deleted is tried again on the next start.
            runCatching(action).onFailure {
                System.err.println("skrymer-ai: what an upgrade kept couldn't be deleted, so the next start tries: $it")
            }
        }

        /** Stops the server with a fast shutdown: open sessions are ended, and the cluster is left consistent. */
        @Synchronized
        fun stop() {
            EmbeddedPostgres.stop(process.toHandle())
            lock?.close()
            lock = null
        }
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

        /**
         * The exit code of a backend whose data a major version of PostgreSQL made that it can neither
         * read nor upgrade: a newer one, or an older one with no copy of its server left (EX_CONFIG).
         */
        const val EXIT_ANOTHER_MAJOR = 78

        /** The exit code of a backend whose upgrade of its data failed, the data untouched (EX_SOFTWARE). */
        const val EXIT_UPGRADE_FAILED = 70

        /**
         * The exit code of a backend with too little disk space free to upgrade its data, or to keep a
         * copy of its server (EX_TEMPFAIL).
         */
        const val EXIT_NO_SPACE = 75

        /**
         * The exit code of a backend whose data another running backend holds: sysexits.h has no code
         * for a resource in use, and EX_CANTCREAT's "can't create" is nearest: the lock can't be made its.
         */
        const val EXIT_IN_USE = 73

        /** The file whose lock one backend at a time holds while it runs on the data. */
        private const val LOCK = "lock"

        /** The data folders this JVM holds the lock of. */
        private val HELD: MutableSet<Path> = java.util.concurrent.ConcurrentHashMap.newKeySet()

        /** The folder of the copies of the server kept per major. */
        internal const val RUNTIME = "runtime"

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
        internal const val MB = 1L shl 20

        /** What the server logs when its port is taken (in the C locale), and how many ports it tries. */
        private const val PORT_TAKEN = "Address already in use"
        private const val PORT_ATTEMPTS = 3

        /** postmaster.pid's line saying the server's status, counting from 0. */
        private const val STATUS_LINE = 7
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

        /**
         * How often the backend says, while it upgrades the data, that it still does, which the desktop
         * shell waits on for as long as it hears it, up to three of these (skrymer-ai ADR 0038).
         */
        val HEARTBEAT: Duration = Duration.ofSeconds(10)

        /**
         * How long pg_dump and pg_restore may make no progress, writing nothing and running no statement,
         * before they are taken for hung and stopped; and how long initdb, whose work is the same for any
         * data, may take (skrymer-ai ADR 0038).
         */
        val STALL: Duration = Duration.ofMinutes(3)
        val INITDB_LIMIT: Duration = Duration.ofMinutes(3)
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
            runCatching { process.onExit().get(IMMEDIATE_SHUTDOWN.toMillis(), TimeUnit.MILLISECONDS) }
        }

        /**
         * Stops a server left running on the cluster in [cluster] by an app that died without stopping it:
         * its pid is in postmaster.pid, alive, and a `postgres` on this folder. Called with the data's
         * lock held, so no running app's server is on it: a running app holds the lock until its server
         * stops. A pid that is gone, or now another program's, leaves a stale file, which is deleted.
         */
        internal fun stopStaleServer(cluster: Path) {
            val lock = cluster.resolve("postmaster.pid")
            val pid = lock.takeIf { it.exists() }?.readLines()?.firstOrNull()?.trim()?.toLongOrNull() ?: return
            val stale = ProcessHandle.of(pid).filter { it.isAlive && isServerOf(it, cluster) }.orElse(null)
            if (stale == null) Files.deleteIfExists(lock) else stop(stale)
        }

        private fun isServerOf(process: ProcessHandle, cluster: Path): Boolean {
            val info = process.info()
            // A binary replaced since it started, as an update replaces the app's, reads "… (deleted)" in /proc.
            return info.command().map { it.removeSuffix(DELETED).endsWith("/postgres") }.orElse(false) &&
                info.arguments().map { cluster.toString() in it }.orElse(false)
        }

        /**
         * Waits until [process] says in [cluster]'s postmaster.pid that it takes connections, true then;
         * false when it exits because its port was taken, as what its log, [output], got past its first
         * [from] bytes says, since an upgrade's servers share one log; failing with the log's end if it
         * exits otherwise.
         */
        private fun awaitReady(process: Process, cluster: Path, output: Path, from: Long): Boolean {
            val deadline = System.nanoTime() + START_TIMEOUT.toNanos()
            val lock = cluster.resolve("postmaster.pid")
            while (System.nanoTime() < deadline) {
                if (!process.isAlive) {
                    if (PORT_TAKEN in Tools.since(output, from)) return false
                    throw EmbeddedPostgresException(
                        "PostgreSQL exited (${process.exitValue()}) before it was ready. " +
                            "Its log, $output, ends:\n${Tools.tail(output)}",
                    )
                }
                val lines = runCatching { lock.readLines() }.getOrDefault(emptyList())
                val ours = lines.size > STATUS_LINE && lines[0].trim() == process.pid().toString()
                if (ours && lines[STATUS_LINE].trim() == READY) return true
                Thread.sleep(POLL.toMillis())
            }
            stop(process.toHandle())
            throw EmbeddedPostgresException(
                "PostgreSQL wasn't ready within ${START_TIMEOUT.toSeconds()}s. Its log, $output, ends:\n" +
                    Tools.tail(output),
            )
        }
    }
}

/**
 * cluster.properties in [file]: the settings initdb made the cluster with, the major it is, the copy
 * of its server kept for a later major (skrymer-ai ADR 0037, ADR 0038), and, after an upgrade, the
 * major it came from and the name its old cluster is kept under, as `key=value` lines. It is written
 * whole, through a file moved over it, so it is never half written.
 */
internal class ClusterProperties(private val file: Path) {
    fun read(): Map<String, String> =
        if (!file.exists()) {
            emptyMap()
        } else {
            file.readLines().filter { '=' in it && !it.startsWith("#") }
                .associate { it.substringBefore('=').trim() to it.substringAfter('=').trim() }
        }

    /** The settings initdb made the cluster with, as recorded, else today's. */
    fun initdb(): List<String> =
        read()["initdb"]?.split(" ")?.filter { it.isNotBlank() }?.takeIf { it.isNotEmpty() } ?: EmbeddedPostgres.INITDB

    fun write(values: Map<String, String>) = writeAtomically(
        file,
        "# The settings initdb made the cluster in data/ with, the major it is, the copy of its server a\n" +
            "# later major upgrades it with, and what an upgrade kept (skrymer-ai ADR 0037, ADR 0038).\n" +
            values.entries.joinToString("") { (key, value) -> "$key=$value\n" },
    )

    /** Records [changes] and drops the keys [removed], keeping the rest and the initdb settings. */
    fun update(changes: Map<String, String>, removed: Set<String> = emptySet()) =
        write(mapOf("initdb" to initdb().joinToString(" ")) + read() + changes - removed)
}

/**
 * The copies of the server kept per major in [home]'s `runtime`, from the bundled [binaries]: the
 * server, its libraries and share, and their licences, which is all reading a cluster takes, so the
 * version of the app on the next major can still start this one's server to upgrade the cluster
 * (skrymer-ai ADR 0038). [properties] records the copy the cluster's major runs from; a copy is
 * refused when [freeSpace] has too little room for it.
 */
internal class Runtimes(
    private val binaries: Path,
    home: Path,
    private val properties: ClusterProperties,
    private val freeSpace: (Path) -> Long,
) {
    private val folder = home.resolve(EmbeddedPostgres.RUNTIME)

    /**
     * Keeps a copy of the bundled server of [major], whose `postgres --version` is [version], unless
     * one of the same release is there: an update to a later minor replaces it, so the next major's
     * upgrade reads the cluster with the server that last wrote it. It is copied into a folder beside
     * it, each file synced, and moved into place, so a copy a crash cut short is never taken for one;
     * such a copy, and one replaced, is deleted.
     */
    fun keep(major: Int, version: String) {
        Files.createDirectories(folder)
        Files.list(folder).use { entries -> entries.filter { it.fileName.toString().startsWith(".") }.toList() }
            .forEach { it.toFile().deleteRecursively() }
        val kept = folder.resolve("$major")
        if (!kept.exists() || versionOf(kept) != version) replace(kept, major)
        val runtime = "${EmbeddedPostgres.RUNTIME}/$major"
        val recorded = properties.read()
        if (recorded["runtime"] != runtime || recorded["major"] != "$major") {
            properties.update(mapOf("major" to "$major", "runtime" to runtime))
        }
    }

    /** How large a copy of the bundled server is, in bytes. */
    fun size(): Long = PARTS.map(binaries::resolve).filter { it.exists() }.sumOf { part ->
        Files.walk(part).use { files -> files.filter { Files.isRegularFile(it) }.mapToLong { Files.size(it) }.sum() }
    }

    /** Copies the bundled server of [major] into [kept], in place of any copy there, refused without room for it. */
    private fun replace(kept: Path, major: Int) {
        val needed = size()
        if (freeSpace(folder) < needed) throw noSpace(major, needed)
        val staged = folder.resolve(".$major-${System.nanoTime()}")
        try {
            PARTS.map(binaries::resolve).filter { it.exists() }.forEach { copy(it, staged) }
        } catch (failure: IOException) {
            staged.toFile().deleteRecursively()
            throw if (failure is FileSystemException && failure.reason == NO_SPACE) {
                noSpace(major, needed)
            } else {
                EmbeddedPostgresException("the app couldn't keep a copy of its PostgreSQL in $folder: $failure")
            }
        }
        val replaced = folder.resolve(".$major-replaced-${System.nanoTime()}")
        if (kept.exists()) Files.move(kept, replaced, StandardCopyOption.ATOMIC_MOVE)
        Files.move(staged, kept, StandardCopyOption.ATOMIC_MOVE)
        syncFolder(folder)
        replaced.toFile().deleteRecursively()
    }

    private fun noSpace(major: Int, needed: Long) = EmbeddedPostgresException(
        "keeping a copy of PostgreSQL $major in $folder, which a later version of the app upgrades the data with, " +
            "needs about ${needed / EmbeddedPostgres.MB + 1} MB free, and the disk has " +
            "${freeSpace(folder) / EmbeddedPostgres.MB} MB: free some space and start the app again",
        EmbeddedPostgres.EXIT_NO_SPACE,
    )

    /** Copies [source], a file or a folder of the binaries, to the same place under [staged], synced. */
    private fun copy(source: Path, staged: Path) = Files.walk(source).use { files ->
        files.forEach { file ->
            val target = staged.resolve(binaries.relativize(file).toString())
            if (Files.isDirectory(file)) {
                Files.createDirectories(target)
            } else {
                Files.createDirectories(target.parent)
                Files.copy(file, target, StandardCopyOption.COPY_ATTRIBUTES)
                FileChannel.open(target, StandardOpenOption.READ).use { it.force(true) }
            }
        }
    }

    private companion object {
        val PARTS = listOf("bin/postgres", "lib", "share", "LICENSE", "COPYRIGHT")

        /** What Linux's ENOSPC reads as in a FileSystemException's reason. */
        const val NO_SPACE = "No space left on device"

        /** What the server in [binaries] says `postgres --version` is, such as "postgres (PostgreSQL) 18.7". */
        fun versionOf(binaries: Path): String? = runCatching {
            Tools.outputOf(listOf(binaries.resolve("bin/postgres").toString(), "--version")).trim()
        }.getOrNull()
    }
}

/** Runs the bundled tools, each within a limit, and reads the logs they and the server write. */
internal object Tools {
    private const val LOG_LINES = 20
    private val WATCH = Duration.ofSeconds(1)
    private val KILLED = Duration.ofSeconds(5)

    /** How long a tool may run: [Within] a fixed time, or as long as it makes progress ([WhileProgressing]). */
    sealed interface Limit {
        /** Stopped once it has run for [time]. */
        data class Within(val time: Duration) : Limit

        /** Stopped once what [progress] reads, checked every second, has stayed the same for [stall]. */
        class WhileProgressing(val stall: Duration, val progress: () -> Any) : Limit
    }

    /**
     * Runs [command], its output and errors appended to [output], with [environment] besides the
     * JVM's, failing with the end of [output] when it exits other than 0, or when it outruns [limit],
     * when it and everything it started are killed first.
     */
    fun runLogged(command: List<String>, output: Path, environment: Map<String, String> = emptyMap(), limit: Limit) {
        val process = ProcessBuilder(command).redirectErrorStream(true)
            .redirectOutput(Redirect.appendTo(output.toFile()))
            .also { it.environment().putAll(environment) }
            .start()
        val name = Path.of(command.first()).fileName
        val outran = outran(process, limit)
        if (outran != null) {
            kill(process)
            throw EmbeddedPostgresException(
                "$name $outran, so it was stopped. Its log, $output, ends:\n${tail(output)}",
            )
        }
        if (process.exitValue() != 0) {
            throw ToolFailed("$name failed (${process.exitValue()}). Its log, $output, ends:\n${tail(output)}")
        }
    }

    /** Whether [tool]'s session is running a statement, not waiting on a lock or on the tool itself. */
    fun busyIn(watch: java.sql.Connection, tool: String): Boolean = runCatching {
        watch.prepareStatement(
            "SELECT count(*) FROM pg_stat_activity WHERE application_name = ? AND state = 'active' " +
                "AND coalesce(wait_event_type, '') NOT IN ('Lock', 'Client')",
        ).use { query ->
            query.setString(1, tool)
            query.executeQuery().use { it.next() && it.getLong(1) > 0 }
        }
    }.getOrDefault(false)

    /** How many bytes the files in [path] hold, none when it isn't there. */
    fun sizeOf(path: Path): Long = if (!path.exists()) {
        0L
    } else {
        runCatching {
            Files.walk(path).use { files ->
                files.filter { Files.isRegularFile(it) }.mapToLong { Files.size(it) }.sum()
            }
        }.getOrDefault(0L)
    }

    /** Waits for [process] to exit, null once it has, or how it outran [limit] when it did first. */
    private fun outran(process: Process, limit: Limit): String? {
        val started = System.nanoTime()
        var seen = (limit as? Limit.WhileProgressing)?.progress?.invoke()
        var progressed = started
        var outran: String? = null
        while (outran == null && !process.waitFor(WATCH.toMillis(), TimeUnit.MILLISECONDS)) {
            val now = System.nanoTime()
            outran = when (limit) {
                is Limit.Within ->
                    "didn't finish within ${limit.time.toSeconds()}s".takeIf { now - started > limit.time.toNanos() }
                is Limit.WhileProgressing -> {
                    val progress = limit.progress()
                    if (progress != seen) {
                        seen = progress
                        progressed = now
                    }
                    "made no progress for ${limit.stall.toSeconds()}s"
                        .takeIf { now - progressed > limit.stall.toNanos() }
                }
            }
        }
        return outran
    }

    /** Kills [process] and every process it started, which a shell script's tool leaves running otherwise. */
    private fun kill(process: Process) {
        val all = process.descendants().toList() + process.toHandle()
        all.forEach { it.destroyForcibly() }
        all.forEach { runCatching { it.onExit().get(KILLED.toMillis(), TimeUnit.MILLISECONDS) } }
    }

    /** What [command] printed, its output and errors together, failing with it when it exits other than 0. */
    fun outputOf(command: List<String>): String {
        val process = ProcessBuilder(command).redirectErrorStream(true).start()
        val output = process.inputStream.bufferedReader().readText()
        if (process.waitFor() != 0) {
            throw EmbeddedPostgresException("${command.first()} failed (${process.exitValue()}):\n${output.trim()}")
        }
        return output
    }

    /** What [output] has had written to it past its first [from] bytes: this server's own lines of a shared log. */
    fun since(output: Path, from: Long): String = runCatching {
        Files.newInputStream(output).use { it.skipNBytes(from); it.readAllBytes().decodeToString() }
    }.getOrDefault("")

    fun tail(output: Path) =
        runCatching { output.readLines().takeLast(LOG_LINES).joinToString("\n") }.getOrDefault("(no log)")
}

/** Syncs the folder [folder], so the renames in it are on the disk before what follows them. */
internal fun syncFolder(folder: Path) {
    FileChannel.open(folder, StandardOpenOption.READ).use { it.force(true) }
}

/**
 * Writes [text] to [file] through a file beside it, synced, then moved over it, the folder synced
 * after, so the file is whole on the disk, never half written nor empty, whenever the machine stops.
 */
internal fun writeAtomically(file: Path, text: String) {
    val staged = file.resolveSibling("${file.fileName}.new")
    FileChannel.open(
        staged, StandardOpenOption.CREATE, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING,
    ).use { channel ->
        channel.write(java.nio.ByteBuffer.wrap(text.toByteArray()))
        channel.force(true)
    }
    Files.move(staged, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    syncFolder(file.parent)
}

/**
 * Writes [text] to [file], made anew, only the user reading it, and synced, as the cluster's password
 * and the upgrade's passfile are: a cluster made with a password the disk then lost is one nothing opens.
 */
internal fun writeSecret(file: Path, text: String) {
    Files.deleteIfExists(file)
    val ownerOnly = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))
    FileChannel.open(file, setOf(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE), ownerOnly).use { channel ->
        channel.write(java.nio.ByteBuffer.wrap(text.toByteArray()))
        channel.force(true)
    }
}

/** Why the app's database couldn't start, ending the backend with an [exitCode] the desktop shell explains. */
open class EmbeddedPostgresException(
    message: String,
    private val exitCode: Int = EmbeddedPostgres.EXIT_UNAVAILABLE,
    cause: Throwable? = null,
) : RuntimeException(message, cause), ExitCodeGenerator {
    override fun getExitCode() = exitCode
}

/** A bundled tool that ran and exited other than 0, as pg_restore does on an archive it can't restore. */
class ToolFailed(message: String) : EmbeddedPostgresException(message)
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/database/ClusterUpgrade.kt <<'SCAFFOLD_EOF'
package com.initech.desk.database

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.sql.Connection
import java.sql.DriverManager
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.io.path.exists
import kotlin.io.path.listDirectoryEntries
import kotlin.io.path.name
import kotlin.io.path.readText

/** The stages of an upgrade, in order, each reached once the work before it is done. */
enum class UpgradeStage {
    /** The upgrade's folder and plan are written; nothing has run yet. */
    MARKED,

    /** The old major's server runs on the old cluster. */
    OLD_STARTED,

    /** The bundled pg_dump has dumped the old cluster; its server still runs. */
    DUMPED,

    /** initdb has made the new cluster, with the recorded settings and the cluster's password. */
    INITIALIZED,

    /**
     * pg_restore has restored the dump into the new cluster, and the database's settings are made
     * again; its server still runs, and nothing is checked yet.
     */
    RESTORED,

    /** The new cluster matched the old, and is marked as checked; the old data is still in place. */
    CHECKED,

    /** The old cluster is moved aside, and the new one not yet into its place. */
    SWAPPING,

    /** The new cluster is in place; cluster.properties is still the old one's. */
    SWAPPED,
}

/**
 * Brings the cluster in [home]'s `data`, made by an older PostgreSQL major, to the bundled one by
 * dump and restore (skrymer-ai ADR 0038), for [postgres], whose binaries are the bundled ones. The
 * old major's server, from the copy an earlier version of the app kept in `runtime/<major>`, runs on
 * the old cluster while the bundled `pg_dump` dumps it; initdb makes a new cluster beside it with the
 * recorded settings and the same password; `pg_restore` restores the dump into it, and the database's
 * settings are made again; it is checked against the old; and the two are swapped by renaming them.
 * The old cluster is never changed, beyond its server running on it, and is kept until a later start
 * is fully up; every step is restartable, so an app that dies mid-upgrade finishes it, or starts it
 * over, on its next start. The disk's room, the stages and the lines for the shell are [postgres]'s
 * [EmbeddedPostgres.Options].
 */
internal class ClusterUpgrade(private val postgres: EmbeddedPostgres, private val home: Path) {
    private val options = postgres.options
    private val data = postgres.data
    private val work = home.resolve(WORK)
    private val plan = work.resolve("plan")
    private val checked = work.resolve("checked")
    private val restored = work.resolve("data")
    private val dump = work.resolve("dump")
    private val passfile = work.resolve("pgpass")
    private val log = home.resolve(LOG)

    /**
     * Finishes or abandons an upgrade an app died in, true when it finished one. One whose new cluster
     * was checked is swapped in, or its swap finished, by an app on the major it upgraded to, the
     * [bundled] one; an app on another major, as one downgraded since is, undoes what of the swap was
     * done and throws it away. One that hadn't got as far as checked is thrown away, its servers
     * stopped, and the old cluster, untouched, is upgraded again. A checked one whose plan can't be
     * read is left as it is, and the start fails, saying so.
     */
    fun finishInterrupted(bundled: Int): Boolean {
        if (!checked.exists()) {
            if (work.exists()) discard()
            return false
        }
        val plan = Plan.read(plan) ?: throw EmbeddedPostgresException(
            "the upgrade of the app's data in $work was checked, but its plan, $plan, is missing or unreadable, " +
                "so the app can't tell how to finish it. The old data is in $data, or beside it as " +
                "${home.resolve("data.pg*")}, and the upgraded data in $restored or $data",
            EmbeddedPostgres.EXIT_UPGRADE_FAILED,
        )
        if (plan.to == bundled) swap(plan) else undo(plan)
        return plan.to == bundled
    }

    /**
     * Upgrades the old cluster, made by [from], to the bundled major [to], refusing it, untouched,
     * when no copy of [from]'s server is kept, or there is too little room beside it.
     */
    fun upgrade(from: Int, to: Int) {
        val old = home.resolve("${EmbeddedPostgres.RUNTIME}/$from/bin/postgres")
        if (!Files.isExecutable(old)) {
            throw EmbeddedPostgresException(
                "the app's data in $data was made by PostgreSQL $from, and the app keeps no PostgreSQL $from " +
                    "(${EmbeddedPostgres.RUNTIME}/$from) to read it with and upgrade it to PostgreSQL $to: run the " +
                    "version of the app that made it. The data is untouched",
                EmbeddedPostgres.EXIT_ANOTHER_MAJOR,
            )
        }
        EmbeddedPostgres.stopStaleServer(data)
        refuseWithoutRoom(to)
        val plan = Plan(from, to, "data.pg$from-${STAMP.format(Instant.now())}")
        Files.createDirectories(work)
        plan.write(this.plan)
        Files.writeString(log, "Upgrading $data from PostgreSQL $from to $to (skrymer-ai ADR 0038)\n")
        telling(options, to) {
            options.checkpoint(UpgradeStage.MARKED, null)
            // Any exception ends it as a failed upgrade; an Error, such as the JVM running out of memory, isn't
            // the upgrade's to handle, and leaves the work for the next start to throw away.
            runCatching { restore(old) }.onFailure { if (it is Error) throw it else fail(from, to, it) }
            options.checkpoint(UpgradeStage.CHECKED, null)
            swap(plan)
        }
    }

    /**
     * Dumps the old cluster through its own major's server, [old], once a restore's swap the app died
     * in is finished on it, counting what it holds meanwhile, restores the dump into a new cluster,
     * makes the database's settings again, checks it matches the old, and marks it checked, so it is
     * never thrown away after.
     */
    private fun restore(old: Path) {
        val password = postgres.readPassword()
        val escaped = password.replace("""\""", """\\""").replace(":", """\:""")
        writeSecret(passfile, "${EmbeddedPostgres.LOOPBACK}:*:*:${EmbeddedPostgres.USER}:$escaped\n")
        val before = postgres.spawn(old, data, log, password, OLD_SERVER, append = true)
        val facts = try {
            options.checkpoint(UpgradeStage.OLD_STARTED, before)
            // A restore's swap the app died in is finished first, on the old major: pg_dump dumps the live database.
            AppDatabase(postgres, before).finishInterruptedSwap()
            // Counted while pg_dump runs: the old server changes nothing, so both read the same data.
            val counted = CompletableFuture.supplyAsync { Facts.of(before) }
            val part = Path.of("$dump.part")
            run("pg_dump", before, listOf("--format=custom", "--verbose", "--file=$part", EmbeddedPostgres.DATABASE)) {
                listOf(Tools.sizeOf(part))
            }
            Files.move(part, dump, StandardCopyOption.ATOMIC_MOVE)
            val facts = try {
                counted.get()
            } catch (failure: ExecutionException) {
                throw failure.cause ?: failure
            }
            options.checkpoint(UpgradeStage.DUMPED, before)
            facts
        } finally {
            before.stop()
        }
        postgres.makeCluster(restored, postgres.properties.initdb(), log)
        options.checkpoint(UpgradeStage.INITIALIZED, null)
        val after = postgres.spawn(postgres.binary("postgres"), restored, log, password, append = true)
        try {
            run("pg_restore", after, RESTORE + "$dump") { listOf(Tools.sizeOf(restored)) }
            DatabaseSettings.apply(after, facts.settings)
            options.checkpoint(UpgradeStage.RESTORED, after)
            val got = Facts.of(after)
            if (got != facts) {
                throw EmbeddedPostgresException("the restored data doesn't match the old: ${facts.differenceFrom(got)}")
            }
        } finally {
            after.stop()
        }
        Files.writeString(checked, "")
        syncFolder(work)
        say("The restored cluster matches the old one: ${facts.rows.size} tables, ${facts.rows.values.sum()} rows")
    }

    /**
     * Moves the old cluster aside, to the name [plan] keeps it under, and the checked new one into
     * its place, each a rename, then records the new major. Run again after a crash, it does what is
     * left of it.
     */
    private fun swap(plan: Plan) {
        if (restored.exists()) {
            if (data.exists()) Files.move(data, home.resolve(plan.kept), StandardCopyOption.ATOMIC_MOVE)
            syncFolder(home)
            options.checkpoint(UpgradeStage.SWAPPING, null)
            Files.move(restored, data, StandardCopyOption.ATOMIC_MOVE)
            syncFolder(home)
        }
        options.checkpoint(UpgradeStage.SWAPPED, null)
        postgres.properties.update(
            mapOf("major" to "${plan.to}", "upgraded-from" to "${plan.from}", "previous" to plan.kept),
        )
        // The mark goes first, so a crash while the rest goes never leaves it without the plan it needs.
        Files.deleteIfExists(checked)
        syncFolder(work)
        work.toFile().deleteRecursively()
        say("Upgraded to PostgreSQL ${plan.to}; the old data is kept in ${home.resolve(plan.kept)} for now")
    }

    /**
     * Undoes what of [plan]'s swap a dead app did, for an app on another major than it upgraded to:
     * the new cluster, if in `data` (cluster.properties still the old one's, as the swap's last step
     * records the major), goes back to the upgrade's folder, the old one back into `data`, and the
     * upgrade is thrown away.
     */
    private fun undo(plan: Plan) {
        val kept = home.resolve(plan.kept)
        val newInPlace = !restored.exists() && data.resolve("PG_VERSION").exists() &&
            postgres.madeBy() == plan.to && kept.exists()
        if (newInPlace) Files.move(data, restored, StandardCopyOption.ATOMIC_MOVE)
        if (!data.exists() && kept.exists()) Files.move(kept, data, StandardCopyOption.ATOMIC_MOVE)
        syncFolder(home)
        discard()
        say("An app on another major than PostgreSQL ${plan.to} found this upgrade unfinished, and threw it away")
    }

    /**
     * Deletes what upgrades kept, once a start that upgraded nothing is fully up: the old clusters,
     * and every copy of a server but the bundled [major]'s, which the cluster now is.
     */
    fun deleteWhatWasKept(major: Int) {
        val kept = home.listDirectoryEntries("data.pg*")
        val runtimes = home.resolve(EmbeddedPostgres.RUNTIME).takeIf { it.exists() }?.listDirectoryEntries()
            .orEmpty().filter { it.name != "$major" && !it.name.startsWith(".") }
        (kept + runtimes).forEach { it.toFile().deleteRecursively() }
        if (postgres.properties.read().keys.any { it in UPGRADE_KEYS }) {
            postgres.properties.update(emptyMap(), UPGRADE_KEYS)
        }
    }

    /**
     * Refuses the upgrade when the disk lacks room for the new cluster, its log and the dump beside
     * the old, and for the copy of the bundled server kept after it.
     */
    private fun refuseWithoutRoom(to: Int) {
        val needed = ROOM_PER_BYTE * Tools.sizeOf(data) + SLACK + postgres.runtimes.size()
        val free = options.freeSpace(home)
        if (free < needed) {
            throw EmbeddedPostgresException(
                "upgrading the app's data in $data to PostgreSQL $to needs about ${needed / MB} MB free beside it, " +
                    "and the disk has ${free / MB} MB: free some space and start the app again. The data is untouched",
                EmbeddedPostgres.EXIT_NO_SPACE,
            )
        }
    }

    /** Ends an upgrade that failed: its servers stopped already, its work thrown away, the old cluster untouched. */
    private fun fail(from: Int, to: Int, failure: Throwable): Nothing {
        say("The upgrade failed: ${failure.message}")
        discard()
        throw EmbeddedPostgresException(
            "upgrading the app's data in $data from PostgreSQL $from to $to failed, and the data is untouched. " +
                "The upgrade's log, $log, says why: ${failure.message}",
            EmbeddedPostgres.EXIT_UPGRADE_FAILED,
            failure,
        )
    }

    /** Throws away an upgrade's work, once any server a dead app left on either cluster is stopped. */
    private fun discard() {
        EmbeddedPostgres.stopStaleServer(data)
        if (restored.exists()) EmbeddedPostgres.stopStaleServer(restored)
        work.toFile().deleteRecursively()
    }

    /** Runs the bundled [tool] against [server], as the cluster's user, through the passfile, while it progresses. */
    private fun run(tool: String, server: EmbeddedPostgres.Server, arguments: List<String>, written: () -> Any) {
        say("Running $tool")
        postgres.runTool(tool, server, server.username, passfile, log, arguments, written = written)
    }

    /** Adds [line] to the upgrade's log, with the time. */
    private fun say(line: String) {
        Files.writeString(log, "${Instant.now()} $line\n", StandardOpenOption.CREATE, StandardOpenOption.APPEND)
    }

    private companion object {
        const val WORK = "upgrade"
        const val LOG = "upgrade.log"
        const val MB = EmbeddedPostgres.MB

        /** What the backend's output says while it upgrades, which the desktop shell reads (skrymer-ai ADR 0038). */
        const val TOLD = "skrymer-ai: upgrading-postgres"

        /**
         * The room an upgrade needs per byte of the old cluster: the new cluster, as large at most; the
         * write-ahead log its restore writes, as large again until a checkpoint recycles it; and the
         * dump, compressed, no larger. A margin besides for the new cluster's own files.
         */
        const val ROOM_PER_BYTE = 3L
        const val SLACK = 64 * MB

        /**
         * The old server's settings: no autovacuum and read-only transactions, so it changes nothing of
         * the old cluster beyond what starting and stopping a server writes.
         */
        val OLD_SERVER = listOf("autovacuum=off", "default_transaction_read_only=on")

        /**
         * pg_restore's options: into the database initdb made, in one transaction, so a restore that
         * fails leaves nothing half restored, stopping at the first error, which one transaction implies,
         * and saying each object it restores in the log. The objects keep their owner and grants, all
         * the cluster's own user's, so a grant to a role the cluster no longer has fails the restore
         * rather than being dropped.
         */
        val RESTORE = listOf(
            "--dbname=${EmbeddedPostgres.DATABASE}", "--single-transaction", "--exit-on-error", "--verbose",
        )

        /** What cluster.properties records of an upgrade until the start after it. */
        val UPGRADE_KEYS = setOf("previous", "upgraded-from")

        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC)

        /**
         * Runs [upgrade], telling the desktop shell through [options], on the backend's output, that the data is being
         * upgraded to [to], and again every heartbeat while it is, so the shell waits as long as it
         * hears from it, then that it is done (skrymer-ai ADR 0038).
         */
        fun telling(options: EmbeddedPostgres.Options, to: Int, upgrade: () -> Unit) {
            val upgrading = "$TOLD to=$to"
            options.tell(upgrading)
            val beats = Executors.newSingleThreadScheduledExecutor { beat ->
                Thread(beat, "embedded-postgres-upgrade-heartbeat").apply { isDaemon = true }
            }
            val every = options.heartbeat.toMillis()
            beats.scheduleAtFixedRate({ options.tell(upgrading) }, every, every, TimeUnit.MILLISECONDS)
            try {
                upgrade()
            } finally {
                beats.shutdownNow()
                beats.awaitTermination(every, TimeUnit.MILLISECONDS)
                options.tell("$TOLD done")
            }
        }
    }
}

/** An upgrade from the major [from] to [to], the old cluster to be kept as [kept] beside the new. */
private data class Plan(val from: Int, val to: Int, val kept: String) {
    fun write(file: Path) =
        writeAtomically(file, listOf("from=$from", "to=$to", "kept=$kept").joinToString("") { "$it\n" })

    companion object {
        /** The plan in [file], or null when it is missing or garbled. */
        fun read(file: Path): Plan? = runCatching {
            val values = file.readText().lines().filter { '=' in it }
                .associate { it.substringBefore('=') to it.substringAfter('=') }
            val kept = values.getValue("kept").takeIf { KEPT.matches(it) } ?: error("no kept folder")
            Plan(values.getValue("from").toInt(), values.getValue("to").toInt(), kept)
        }.getOrNull()

        private val KEPT = Regex("""data\.pg\d+-\d{8}T\d{6}Z""")
    }
}

/**
 * What a restore must keep of a cluster: each table's row count, each sequence's value, Flyway's
 * history, and the settings of the database and its user, ALTER DATABASE's and ALTER ROLE's.
 */
private data class Facts(
    val rows: Map<String, Long>,
    val sequences: Map<String, String>,
    val history: List<String>,
    val settings: List<DatabaseSettings.Setting>,
) {
    fun differenceFrom(other: Facts): String = listOfNotNull(
        (rows.keys + other.rows.keys).filter { rows[it] != other.rows[it] }.takeIf { it.isNotEmpty() }
            ?.joinToString(prefix = "rows differ in ") { "$it (${rows[it]} before, ${other.rows[it]} after)" },
        (sequences.keys + other.sequences.keys).filter { sequences[it] != other.sequences[it] }
            .takeIf { it.isNotEmpty() }?.joinToString(prefix = "sequences differ: "),
        "Flyway's history differs".takeIf { history != other.history },
        "the database's settings differ: $settings before, ${other.settings} after"
            .takeIf { settings != other.settings },
    ).joinToString("; ")

    companion object {
        /** Every table of the database's own, quoted, outside PostgreSQL's catalogs. */
        const val TABLES = "SELECT format('%I.%I', n.nspname, c.relname) FROM pg_class c " +
            "JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p') " +
            "AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%' ORDER BY 1"

        /** Every sequence's last value, quoted. */
        const val SEQUENCES = "SELECT format('%I.%I', schemaname, sequencename), last_value::text FROM pg_sequences"

        /** Flyway's history tables, quoted, in whichever schema they are. */
        const val HISTORIES = "SELECT format('%I.%I', n.nspname, c.relname) FROM pg_class c " +
            "JOIN pg_namespace n ON n.oid = c.relnamespace " +
            "WHERE c.relname = 'flyway_schema_history' AND c.relkind = 'r'"

        /** The facts of the database of [server]: each table counted once. */
        fun of(server: EmbeddedPostgres.Server): Facts =
            DriverManager.getConnection(server.url, server.username, server.password).use { connection ->
                val rows = connection.rows(TABLES).associateWith { table ->
                    connection.rows("SELECT count(*) FROM $table").single().toLong()
                }
                val history = connection.rows(HISTORIES).flatMap { table ->
                    connection.rows("SELECT * FROM $table ORDER BY installed_rank").map { "$table: $it" }
                }
                val sequences = connection.rows(SEQUENCES)
                    .associate { it.substringBefore('|') to it.substringAfter('|') }
                Facts(rows, sequences, history, DatabaseSettings.read(connection))
            }
    }
}

/**
 * The settings ALTER DATABASE and ALTER ROLE give the app's database and its user, in
 * pg_db_role_setting, which a dump without `--create` leaves out, as pg_dumpall's globals do the
 * user's own: read from the old cluster and made again on the new
 * (https://www.postgresql.org/docs/current/app-pgdump.html, `--create`).
 */
internal object DatabaseSettings {
    /** A setting [name] = [value], of the [database] (or every one, when empty) for the [role] (or every one). */
    data class Setting(val role: String, val database: String, val name: String, val value: String)

    /** The database's and its user's settings, each in the order it was set, so the new arrays match the old. */
    private const val READ = "SELECT coalesce(r.rolname, ''), coalesce(d.datname, ''), c.setting " +
        "FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole " +
        "LEFT JOIN pg_database d ON d.oid = s.setdatabase " +
        "CROSS JOIN LATERAL unnest(s.setconfig) WITH ORDINALITY AS c(setting, n) " +
        "WHERE (s.setdatabase = 0 OR d.datname = current_database()) AND (s.setrole = 0 OR r.rolname = current_user) " +
        "ORDER BY 1, 2, c.n"

    /**
     * The settings whose values are lists of names, each element given as a literal of its own, as
     * pg_dumpall's makeAlterConfigCommand gives them (src/fe_utils/string_utils.c, variable_is_guc_list_quote).
     */
    private val LISTS = setOf(
        "local_preload_libraries", "search_path", "session_preload_libraries", "shared_preload_libraries",
        "temp_tablespaces", "unix_socket_directories",
    )

    fun read(connection: Connection): List<Setting> = connection.createStatement().executeQuery(READ).use { rows ->
        buildList {
            while (rows.next()) {
                val (role, database, setting) = (1..COLUMNS).map(rows::getString)
                add(Setting(role, database, setting.substringBefore('='), setting.substringAfter('=')))
            }
        }
    }

    /** Gives the database of [server] and its user each of [settings] again. */
    fun apply(server: EmbeddedPostgres.Server, settings: List<Setting>) {
        if (settings.isEmpty()) return
        DriverManager.getConnection(server.url, server.username, server.password).use { connection ->
            connection.createStatement().use { statement -> settings.forEach { statement.execute(alter(it)) } }
        }
    }

    /** The statement that gives [setting] again. */
    fun alter(setting: Setting): String {
        val target = when {
            setting.role.isEmpty() -> "DATABASE ${identifier(setting.database)}"
            setting.database.isEmpty() -> "ROLE ${identifier(setting.role)}"
            else -> "ROLE ${identifier(setting.role)} IN DATABASE ${identifier(setting.database)}"
        }
        val value = if (setting.name in LISTS) {
            elements(setting.value).joinToString(", ", transform = ::literal)
        } else {
            literal(setting.value)
        }
        return "ALTER $target SET ${identifier(setting.name)} = $value"
    }

    private fun identifier(name: String) = QUOTE + name.replace("$QUOTE", "$QUOTE$QUOTE") + QUOTE

    private fun literal(text: String) = "'${text.replace("'", "''")}'"

    /**
     * The elements of a list setting's [value], as PostgreSQL's SplitGUCList reads them: separated by
     * commas, spaces around them dropped, double quotes around one dropped and doubled ones made single.
     */
    private fun elements(value: String): List<String> = generateSequence(ELEMENT.find(value)) { last ->
        ELEMENT.find(value, last.range.last + 1).takeIf { last.groups["comma"] != null }
    }.map { it.groups["quoted"]?.value?.replace("$QUOTE$QUOTE", "$QUOTE") ?: it.groupValues[BARE] }.toList()

    /** One element, quoted or bare, from where the last ended, and the comma after it, or the end. */
    private val ELEMENT = Regex("""\G\s*(?:"(?<quoted>(?:[^"]|"")*)"|(?<bare>[^,]*?))\s*(?:(?<comma>,)|$)""")
    private const val BARE = 2
    private const val QUOTE = '"'

    /** The columns [READ] gives: the role, the database and the setting. */
    private const val COLUMNS = 3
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
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.ApplicationContextInitializer
import org.springframework.context.ApplicationEvent
import org.springframework.context.ApplicationListener
import org.springframework.context.ConfigurableApplicationContext

/**
 * Hands the context the PostgreSQL [EmbeddedPostgresEnvironment] started for its environment, before
 * any bean is made: registered first, it is destroyed last, after the data source has closed its
 * connections and the web server has finished its requests, and then lets go of the server, which
 * stops once no other context of the JVM uses it. A context that fails to start lets go of it too.
 * Once the context is fully up, its migrations run, the server is told it is ready, and deletes
 * what an earlier upgrade kept (skrymer-ai ADR 0038): a start that fails before then keeps it.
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
        context.addApplicationListener(
            ApplicationListener<ApplicationEvent> { event -> if (event is ApplicationReadyEvent) lease.server.ready() },
        )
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
            ?: EmbeddedPostgres(binaries, home, spawned = ::track).let { Shared(it, it.start()) }
                .also { running[home] = it }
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

    class Shared(val postgres: EmbeddedPostgres, val server: EmbeddedPostgres.Server) {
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

    /** The app's database on the server, as backup and restore use it (skrymer-ai ADR 0039). */
    val database: AppDatabase get() = AppDatabase(shared.postgres, shared.server)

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
cat > backend/src/main/kotlin/com/initech/desk/database/AppDatabase.kt <<'SCAFFOLD_EOF'
package com.initech.desk.database

import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.security.SecureRandom
import java.sql.Connection
import java.sql.DriverManager
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.HexFormat
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlin.io.path.deleteIfExists
import kotlin.io.path.exists
import kotlin.io.path.readLines
import org.slf4j.LoggerFactory

/** The stages of a restore's swap, in order, each reached once the work before it is done. */
enum class SwapStage {
    /** The swap's marker is written; nothing is renamed yet. */
    MARKED,

    /** The live database is renamed to its safety copy's name; the restored one not yet to the live name. */
    LIVE_KEPT,

    /** The restored database has the live name; the marker is still there. */
    SWAPPED,
}

/** An archive pg_restore can't restore, or not into this app's PostgreSQL, saying why; nothing live was touched. */
class ArchiveRefused(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** A swap that failed before the restored database had the live name, and was undone: the live data is as it was. */
class SwapUndone(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/**
 * The app's database on its running [server], as backup and restore use it (skrymer-ai ADR 0039): the
 * bundled `pg_dump` and `pg_restore` of [postgres] run against it under the no-progress watchdog
 * (ADR 0038), each given its password through a passfile only the user reads, never its command line.
 *
 * A restore never touches the live database until its swap: the archive is restored into a staging
 * database, `app_restore_<n>`, owned by a role of the same name made for it, with no superuser,
 * CREATEDB, CREATEROLE, replication or row-security bypass, so whatever SQL a crafted archive carries
 * runs with no more than the right to make objects in its own database. Adopted by the app's user
 * once the caller has checked it, it is swapped in by two renames on a connection to `template1`,
 * since a database can't be renamed while anyone is connected to it, and the live one is kept as the
 * safety copy `before_restore_<UTC time>`. A marker in [EmbeddedPostgres.home], written atomically
 * before the first rename, lets the next start finish a swap an app died in.
 */
class AppDatabase internal constructor(
    private val postgres: EmbeddedPostgres,
    private val server: EmbeddedPostgres.Server,
) {
    private val home = postgres.home
    private val log = home.resolve(LOG)
    private val marker = home.resolve(MARKER)
    private val passfile = home.resolve(PASSFILE)

    /** The free space, in bytes, of the disk the cluster is on, which a restore's staging database fills. */
    fun freeSpace(): Long = postgres.options.freeSpace(home)

    /**
     * Dumps [database], the live one unless named, into [target] while the app keeps serving: all of
     * it in pg_dump's custom format, compressed; or, with [schemaOnly], its schema alone as SQL, with
     * no owner or grant, to compare one database's schema with another's. pg_dump reads the catalogs
     * with a search_path of its own, empty, so a database's settings or objects can't change what it
     * reads (https://www.postgresql.org/support/security/CVE-2018-1058/).
     */
    fun dump(target: Path, database: String = EmbeddedPostgres.DATABASE, schemaOnly: Boolean = false) {
        Files.writeString(log, "")
        // Verbose, pg_dump logs its progress, but a plain dump would carry each object's OID and the time.
        val format = if (schemaOnly) SCHEMA_ONLY else listOf("--format=custom", "--verbose")
        // A schema compared to another's is written under the same session settings, whatever its database's.
        val environment = if (schemaOnly) mapOf("PGOPTIONS" to PINNED) else emptyMap()
        withPassfile(EmbeddedPostgres.USER, server.password) {
            postgres.runTool(
                "pg_dump", server, EmbeddedPostgres.USER, passfile, log,
                format + listOf("--file=$target", database), environment,
            ) { Tools.sizeOf(target) }
        }
    }

    /**
     * Restores [archive] into a new staging database, owned by a new role that is no superuser, as
     * that role, in one transaction, its objects owned by the role and no grant restored; refuses an
     * archive pg_restore can't read or restore with [ArchiveRefused], dropping both. The caller checks
     * the staged database, then [Staged.adopt]s and [Staged.swapIn]s it, or closes it.
     */
    fun stage(archive: Path): Staged {
        Files.writeString(log, "")
        refuseUnreadable(archive)
        val name = STAGING_PREFIX + HexFormat.of().formatHex(ByteArray(SUFFIX_BYTES).also(RANDOM::nextBytes))
        val password = HexFormat.of().formatHex(ByteArray(PASSWORD_BYTES).also(RANDOM::nextBytes))
        val staged = Staged(name, password)
        var restored = false
        try {
            maintenance { connection ->
                connection.run(
                    "CREATE ROLE $name LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT",
                )
                setPassword(connection, name, password)
                connection.run("CREATE DATABASE $name OWNER $name TEMPLATE template0")
            }
            withPassfile(name, password) {
                postgres.runTool("pg_restore", server, name, passfile, log, RESTORE + "--dbname=$name" + "$archive") {
                    Tools.sizeOf(staged.directory)
                }
            }
            restored = true
        } catch (failure: ToolFailed) {
            throw ArchiveRefused(refusal(log, "couldn't be restored"), failure)
        } catch (stopped: EmbeddedPostgresException) {
            throw ArchiveRefused("The backup couldn't be restored, so nothing was changed: ${stopped.message}", stopped)
        } finally {
            if (!restored) staged.close()
        }
        return staged
    }

    /** The safety copies earlier restores kept, newest first. */
    fun safetyCopies(): List<String> =
        maintenance { databases(it) }.filter { it.startsWith(KEPT_PREFIX) }.sortedDescending()

    /** Drops every safety copy but the newest [keep]. */
    fun pruneSafetyCopies(keep: Int) {
        val old = safetyCopies().drop(keep)
        if (old.isEmpty()) return
        maintenance { connection -> old.forEach { connection.run("DROP DATABASE $it WITH (FORCE)") } }
    }

    /**
     * Finishes a restore's swap an app died in, on the start after it, before any connection to the
     * live database: once the marker is written, the restored database was checked and adopted, so
     * the swap is taken through from wherever it stopped, and the live database's safety copy kept.
     * Then drops what a restore that died before its swap left: its staging databases and roles. An
     * upgrade runs it on the old major's server before it dumps the live database.
     */
    internal fun finishInterruptedSwap() = maintenance { connection ->
        // The upgrade starts the old major's server read-only (ClusterUpgrade), and finishes the swap on it first.
        connection.run("SET default_transaction_read_only = off")
        val plan = SwapPlan.read(marker)
        if (plan != null) {
            val existing = databases(connection)
            val live = EmbeddedPostgres.DATABASE
            if (live in existing && plan.staged in existing && plan.kept !in existing) {
                connection.run("ALTER DATABASE $live RENAME TO ${plan.kept}")
            }
            if (live !in databases(connection)) {
                val replacement = if (plan.staged in existing) plan.staged else plan.kept
                connection.run("ALTER DATABASE $replacement RENAME TO $live")
            }
            reopen(connection, plan)
            forgetPlan()
        } else if (marker.exists()) {
            throw EmbeddedPostgresException(
                "a restore's swap in $home was cut short, and its marker, $marker, is unreadable, so the app can't " +
                    "tell how to finish it: the databases are as `$LIST_DATABASES` lists them",
            )
        }
        // Dropping what a restore left is tidying: one that fails is logged, and the start goes on.
        val leftovers = databases(connection).filter { it.startsWith(STAGING_PREFIX) }
            .map { "DROP DATABASE $it WITH (FORCE)" } +
            connection.rows("SELECT rolname FROM pg_roles WHERE starts_with(rolname, '$STAGING_PREFIX')")
                .map { "DROP ROLE $it" }
        leftovers.forEach { drop ->
            runCatching { connection.run(drop) }
                .onFailure { logger.warn("Couldn't tidy a restore's leftover: $drop", it) }
        }
    }

    /** Runs [block] on a connection, as the app's user, to `template1`, where no database it renames is in use. */
    private fun <T> maintenance(block: (Connection) -> T): T = connect(MAINTENANCE).use(block)

    private fun connect(database: String, user: String = EmbeddedPostgres.USER, password: String = server.password) =
        DriverManager.getConnection(urlOf(server, database), user, password)

    /** Runs [block] with the passfile giving [user]'s [password] for this server, deleted after. */
    private fun withPassfile(user: String, password: String, block: () -> Unit) {
        val escaped = password.replace("""\""", """\\""").replace(":", """\:""")
        writeSecret(passfile, "${EmbeddedPostgres.LOOPBACK}:${server.port}:*:$user:$escaped\n")
        try {
            block()
        } finally {
            passfile.deleteIfExists()
        }
    }

    /**
     * Refuses [archive] unless pg_restore reads its header and table of contents: one from a newer
     * PostgreSQL's pg_dump whose archive version this pg_restore doesn't know is refused as such.
     */
    private fun refuseUnreadable(archive: Path) {
        val list = listOf(postgres.binary("pg_restore").toString(), "--list", "--file=/dev/null", "$archive")
        try {
            Tools.runLogged(list, log, limit = Tools.Limit.Within(postgres.options.stall))
        } catch (failure: ToolFailed) {
            throw ArchiveRefused(refusal(log, "can't be read"), failure)
        } catch (stopped: EmbeddedPostgresException) {
            throw ArchiveRefused("The backup can't be read, so nothing was changed: ${stopped.message}", stopped)
        }
    }

    /** Deletes the swap's marker, the folder synced, so a later start never finishes a swap again. */
    private fun forgetPlan() {
        marker.deleteIfExists()
        syncFolder(home)
    }

    /**
     * A staging database [name], owned by the role of the same name, whose [password] it logs in
     * with: where the caller migrates and checks a restore before it goes live.
     */
    inner class Staged internal constructor(val name: String, val password: String) : AutoCloseable {
        val url: String get() = urlOf(server, name)
        val username: String get() = name

        /** The staged database's own folder in the cluster, `base/<oid>`, which its restore's progress is read from. */
        val directory: Path by lazy {
            val oid = maintenance { it.rows("SELECT oid FROM pg_database WHERE datname = '$name'").single() }
            postgres.data.resolve("base/$oid")
        }
        private var adopted = false
        private var swapped = false

        /**
         * Takes from the staged database what its restore role could set on it, before any superuser
         * connects to it, its schema check's included: the role can't log in again and its sessions
         * are ended, then the database's settings, every role's in it and the role's own are reset,
         * and its connection limit and template flag put back.
         */
        fun seal() {
            maintenance { connection ->
                connection.run("ALTER ROLE $name NOLOGIN")
                connection.run("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '$name'")
                connection.run("ALTER DATABASE $name RESET ALL")
                connection.run("ALTER ROLE ALL IN DATABASE $name RESET ALL")
                connection.run("ALTER ROLE $name RESET ALL")
                connection.run("ALTER DATABASE $name WITH ALLOW_CONNECTIONS true CONNECTION LIMIT -1 IS_TEMPLATE false")
            }
        }

        /**
         * Gives the staged database and everything in it to the app's user, as the live one is, and
         * drops its role: first it is [seal]ed again, before the app's user connects to it; then the
         * live database's own settings, `ALTER DATABASE … SET` and the app user's `ALTER ROLE … IN
         * DATABASE … SET`, are given to it, since they are kept by database and a dump has none of them.
         */
        fun adopt() {
            val live = connect(EmbeddedPostgres.DATABASE).use(DatabaseSettings::read)
                .filter { it.database.isNotEmpty() }
            seal()
            connect(name).use { connection ->
                connection.run("REASSIGN OWNED BY $name TO ${EmbeddedPostgres.USER}")
                connection.run("DROP OWNED BY $name")
            }
            maintenance { connection ->
                connection.run("ALTER DATABASE $name OWNER TO ${EmbeddedPostgres.USER}")
                connection.run("DROP ROLE $name")
                live.forEach { connection.run(DatabaseSettings.alter(it.copy(database = name))) }
            }
            adopted = true
        }

        /**
         * Swaps the adopted database in for the live one, which is kept as a safety copy, whose name
         * it answers. [pause] holds the app's pool off the live database until the [AutoCloseable] it
         * answers is closed; the swap then closes the live database to new connections, ends the
         * sessions still on it, and renames the two. A failure before the restored database has the
         * live name undoes what was done, the live data untouched; [checkpoint] is told each stage.
         */
        fun swapIn(pause: () -> AutoCloseable, checkpoint: (SwapStage) -> Unit = {}): String {
            check(adopted) { "the staged database $name is swapped in once adopted" }
            val plan = SwapPlan(name, KEPT_PREFIX + STAMP.format(Instant.now()))
            pause().use {
                runCatching {
                    plan.write(marker)
                    checkpoint(SwapStage.MARKED)
                    maintenance { connection -> rename(connection, plan, checkpoint) }
                }.onFailure { failure ->
                    // Undone, the live data is as it was: a refusal to try again, not an error.
                    runCatching { maintenance { connection -> undo(connection, plan) } }.onFailure { undoFailed ->
                        failure.addSuppressed(undoFailed)
                        throw failure
                    }
                    throw SwapUndone(
                        "The databases couldn't be swapped, and the swap was undone, so nothing was changed: " +
                            "${failure.message}",
                        failure,
                    )
                }
                checkpoint(SwapStage.SWAPPED)
                swapped = true
                runCatching { maintenance { connection -> reopen(connection, plan) } }
                // The swap is done; a marker left behind is let go at the next start (finishInterruptedSwap).
                runCatching { forgetPlan() }.onFailure { logger.warn("Couldn't delete the swap's marker, $marker", it) }
            }
            return plan.kept
        }

        private fun rename(connection: Connection, plan: SwapPlan, checkpoint: (SwapStage) -> Unit) {
            val live = EmbeddedPostgres.DATABASE
            connection.run("ALTER DATABASE $live WITH ALLOW_CONNECTIONS false")
            endSessions(connection, live)
            connection.run("ALTER DATABASE $live RENAME TO ${plan.kept}")
            checkpoint(SwapStage.LIVE_KEPT)
            connection.run("ALTER DATABASE ${plan.staged} RENAME TO $live")
        }

        /** Puts the live database back under its name, open again, and forgets the swap; [close] drops the staged. */
        private fun undo(connection: Connection, plan: SwapPlan) {
            val existing = databases(connection)
            if (EmbeddedPostgres.DATABASE !in existing && plan.kept in existing) {
                connection.run("ALTER DATABASE ${plan.kept} RENAME TO ${EmbeddedPostgres.DATABASE}")
            }
            connection.run("ALTER DATABASE ${EmbeddedPostgres.DATABASE} WITH ALLOW_CONNECTIONS true")
            forgetPlan()
        }

        /** Drops the staged database and its role, unless it was swapped in. */
        override fun close() {
            if (swapped) return
            runCatching {
                maintenance { connection ->
                    connection.run("DROP DATABASE IF EXISTS $name WITH (FORCE)")
                    connection.run("DROP ROLE IF EXISTS $name")
                }
            }
        }
    }

    private companion object {
        const val LOG = "restore.log"
        const val MARKER = "restore-swap"
        const val PASSFILE = "restore.pgpass"
        const val MAINTENANCE = "template1"
        const val STAGING_PREFIX = "app_restore_"
        const val KEPT_PREFIX = "before_restore_"
        const val SUFFIX_BYTES = 6
        const val PASSWORD_BYTES = 32
        val RANDOM = SecureRandom()
        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("uuuuMMdd_HHmmss_SSSSSS").withZone(ZoneOffset.UTC)

        /** pg_dump's options for a schema alone, as SQL, with no owner or grant: what two databases compare. */
        val SCHEMA_ONLY = listOf("--format=plain", "--schema-only", "--no-owner", "--no-privileges")

        /**
         * pg_restore's options: one transaction, so a restore that fails leaves nothing half restored,
         * stopping at the first error; every object owned by the restoring role, no grant restored; and
         * each object said in the log, which the watchdog reads as progress.
         */
        val RESTORE = listOf("--single-transaction", "--exit-on-error", "--no-owner", "--no-privileges", "--verbose")
    }
}

private val logger = LoggerFactory.getLogger(AppDatabase::class.java)

/**
 * Gives [role] its [password] on [connection] as a SCRAM-SHA-256 verifier, which the server keeps as
 * it is (https://www.postgresql.org/docs/18/sql-createrole.html, PASSWORD), with statement logging
 * off for the session, so the password reaches no log, even on an error
 * (https://www.postgresql.org/docs/18/runtime-config-logging.html).
 */
private fun setPassword(connection: Connection, role: String, password: String) {
    connection.run("SET log_statement = 'none'")
    connection.run("SET log_min_error_statement = 'panic'")
    connection.run("ALTER ROLE $role PASSWORD '${scramVerifier(password)}'")
}

/**
 * The SCRAM-SHA-256 verifier of [password], as PostgreSQL stores one: `SCRAM-SHA-256$<iterations>:
 * <salt>$<StoredKey>:<ServerKey>` (RFC 5802 §3, RFC 7677). The password is hex, so SASLprep leaves it
 * as it is.
 */
private fun scramVerifier(password: String): String {
    val salt = ByteArray(SCRAM_SALT_BYTES).also(SecureRandom()::nextBytes)
    val salted = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        .generateSecret(PBEKeySpec(password.toCharArray(), salt, SCRAM_ITERATIONS, SCRAM_KEY_BITS)).encoded
    fun hmac(text: String) = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(salted, "HmacSHA256")) }
        .doFinal(text.toByteArray(Charsets.US_ASCII))
    val stored = MessageDigest.getInstance("SHA-256").digest(hmac("Client Key"))
    val base64 = Base64.getEncoder()
    return "SCRAM-SHA-256\$$SCRAM_ITERATIONS:${base64.encodeToString(salt)}" +
        "\$${base64.encodeToString(stored)}:${base64.encodeToString(hmac("Server Key"))}"
}

private const val SCRAM_SALT_BYTES = 16
private const val SCRAM_ITERATIONS = 4096
private const val SCRAM_KEY_BITS = 256

/**
 * The session settings a schema-only dump runs under, beside those pg_dump sets itself (an empty
 * search_path, ISO dates, no statement or lock timeout): the time zone timestamps are written in, and
 * the rest a database's own settings could change, pinned (https://www.postgresql.org/docs/18/libpq-envars.html).
 */
private const val PINNED =
    "-c TimeZone=UTC -c statement_timeout=0 -c lock_timeout=0 -c idle_in_transaction_session_timeout=0 " +
        "-c transaction_timeout=0 -c default_transaction_read_only=off"

private const val ERROR_LINES = 3
private const val LIST_DATABASES = "SELECT datname FROM pg_database"
private val SESSIONS_GONE: Duration = Duration.ofSeconds(10)
private val TERMINATE_WAIT: Duration = Duration.ofSeconds(1)

private fun databases(connection: Connection) = connection.rows(LIST_DATABASES)

private fun urlOf(server: EmbeddedPostgres.Server, database: String) =
    "jdbc:postgresql://${EmbeddedPostgres.LOOPBACK}:${server.port}/$database"

/** Why pg_restore refused the archive, from the errors in its log, as a sentence for the user. */
private fun refusal(log: Path, what: String): String {
    val errors = runCatching { log.readLines() }.getOrDefault(emptyList())
        .filter { "error:" in it || it.startsWith("DETAIL:") || it.startsWith("HINT:") }
        .map { it.substringAfter("error: ").trim() }
    if (errors.any { "unsupported version" in it }) {
        return "The backup was made by a newer version of PostgreSQL than this app's, which can't read it " +
            "(${errors.first { "unsupported version" in it }}). Update the app, then restore it."
    }
    val why = errors.take(ERROR_LINES).joinToString(" ").ifEmpty { Tools.tail(log) }
    return "The backup $what, so nothing was changed: $why"
}

/** Lets connections into the live database and its safety copy again, which the swap closed. */
private fun reopen(connection: Connection, plan: SwapPlan) {
    val existing = databases(connection)
    listOf(EmbeddedPostgres.DATABASE, plan.kept).filter { it in existing }
        .forEach { connection.run("ALTER DATABASE $it ALLOW_CONNECTIONS true") }
}

/**
 * Ends every other session on [database], which is closed to new ones, waiting until they have
 * gone: a rename is refused while any is there.
 */
private fun endSessions(connection: Connection, database: String) {
    val deadline = System.nanoTime() + SESSIONS_GONE.toNanos()
    val others = "FROM pg_stat_activity WHERE datname = '$database' AND pid <> pg_backend_pid()"
    while (connection.rows("SELECT count(*) $others").single() != "0") {
        check(System.nanoTime() < deadline) {
            "sessions on $database didn't end within ${SESSIONS_GONE.toSeconds()}s"
        }
        connection.rows("SELECT pg_terminate_backend(pid, ${TERMINATE_WAIT.toMillis()}) $others")
    }
}

/** A swap of the staged database [staged] in for the live one, kept as [kept]. */
private data class SwapPlan(val staged: String, val kept: String) {
    fun write(file: Path) = writeAtomically(file, "staged=$staged\nkept=$kept\n")

    companion object {
        private val STAGED = Regex("""app_restore_[0-9a-f]+""")
        private val KEPT = Regex("""before_restore_\d{8}_\d{6}_\d{6}""")

        /** The plan in [file], or null when there is none or it is garbled. */
        fun read(file: Path): SwapPlan? = runCatching {
            val values = file.readLines().filter { '=' in it }
                .associate { it.substringBefore('=') to it.substringAfter('=') }
            SwapPlan(
                values.getValue("staged").takeIf(STAGED::matches)!!,
                values.getValue("kept").takeIf(KEPT::matches)!!,
            )
        }.getOrNull()
    }
}

internal fun Connection.run(sql: String) {
    createStatement().use { it.execute(sql) }
}

/** Each row [query] returns, its columns joined by `|`, a null as "null". */
internal fun Connection.rows(query: String): List<String> = createStatement().use { statement ->
    statement.executeQuery(query).use { result ->
        buildList {
            while (result.next()) add((1..result.metaData.columnCount).joinToString("|") { "${result.getString(it)}" })
        }
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/Backups.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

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
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/PostgresBackups.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import com.initech.desk.database.ArchiveRefused
import com.initech.desk.database.Lease
import com.initech.desk.database.SwapStage
import com.initech.desk.database.SwapUndone
import com.zaxxer.hikari.HikariDataSource
import com.zaxxer.hikari.HikariPoolMXBean
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.util.UUID
import javax.sql.DataSource
import kotlin.io.path.deleteIfExists
import org.flywaydb.core.Flyway
import org.slf4j.LoggerFactory
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.context.ApplicationEventPublisher
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.stereotype.Service

/**
 * Backs up and restores the app's embedded PostgreSQL database while the app runs (skrymer-ai ADR
 * 0039), through the bundled `pg_dump` and `pg_restore` that the server's [lease] runs
 * ([database's AppDatabase][Lease.database]), never psql, nor a dump in plain SQL.
 *
 * A backup is `pg_dump --format=custom` of the live database, staged in the staging folder, which so
 * needs room for one compressed copy of the data: pg_dump reads one snapshot, so the app keeps serving
 * and writing meanwhile.
 *
 * A restore stages the upload, refuses what isn't a custom-format archive pg_restore can read, one
 * from a newer PostgreSQL among them, and one the disk lacks room for; restores it into a staging
 * database as a role that is no superuser; migrates it with the app's own Flyway as that role,
 * refusing one from a newer version of the app as SQLite's restore does ([migrateStaged]); refuses
 * one whose schema, migrated, isn't the live database's to the letter, so it brings no function,
 * trigger, default or other code the app doesn't have ([ArchiveChecks]); then gives it to the app's
 * user and swaps it in by renames, the app's pool held off the live database meanwhile, keeping the
 * live one as the safety copy, the last [KEEP] of them. Anything that keeps the database's data in
 * memory listens for [DataRestored], published once the pool is serving the restored database; once
 * the data is replaced, a listener's failure, or the pruning's, is logged and the restore still
 * answers.
 */
@Service
@EnableConfigurationProperties(BackupProperties::class)
class PostgresBackups(
    private val dataSource: DataSource,
    private val lease: Lease,
    private val flyway: Flyway,
    private val properties: BackupProperties,
    private val events: ApplicationEventPublisher,
) : Backups {
    override val maxRestoreSize: Long get() = properties.maxRestoreSize.toBytes()

    /** A custom-format archive, `.dump` as pg_dump's documentation names one; no media type is registered for it. */
    override val format = BackupFormat("dump", "application/octet-stream", "as a database inside the app's PostgreSQL")

    /** The free space, in bytes, where the staging database goes; the tests replace it. */
    internal var freeSpace: () -> Long = { lease.database.freeSpace() }

    /** The app's pool, which a swap holds; the tests replace it. */
    internal var pool: () -> HikariPoolMXBean? = { dataSource.unwrap(HikariDataSource::class.java).hikariPoolMXBean }

    /** Migrates the staged database, given as its restore role's; the tests replace it. */
    internal var migrate: (DataSource) -> Unit = { staged -> migrateStaged(flyway, staged) }

    /** Told each stage of the swap; the tests replace it. */
    internal var swapCheckpoint: (SwapStage) -> Unit = {}

    override fun stagingFile(what: String): Path =
        Files.createDirectories(properties.stagingDir).resolve("$what-${UUID.randomUUID()}.dump")

    @Synchronized
    override fun backUpTo(target: Path) = lease.database.dump(target)

    /** Replaces the live database with the archive in [body] once it passes every check; answers its safety copy. */
    @Synchronized
    override fun restore(body: InputStream, declaredLength: Long): String {
        val staged = stagingFile("restore")
        try {
            stageUpload(body, declaredLength, staged, maxRestoreSize)
            refuseWhatIsNoArchive(staged)
            refuseWithoutRoom(Files.size(staged))
            val database = lease.database
            val restored = try {
                database.stage(staged)
            } catch (refused: ArchiveRefused) {
                refuse(refused.message.orEmpty(), refused)
            }
            val kept = restored.use {
                val asRestorer = DriverManagerDataSource(restored.url, restored.username, restored.password)
                migrate(asRestorer)
                restored.seal()
                ArchiveChecks.refuseForeignSchema(database, restored.name, ::stagingFile)
                restored.adopt()
                try {
                    restored.swapIn(::pausePool, swapCheckpoint)
                } catch (undone: SwapUndone) {
                    throw RestoreBlocked("${undone.message} Try again.", undone)
                }
            }
            runCatching { events.publishEvent(DataRestored) }
                .onFailure { log.error("The data was restored, but a listener of DataRestored failed", it) }
            runCatching { database.pruneSafetyCopies(KEEP) }
                .onFailure { log.warn("Couldn't drop the old safety copies", it) }
            return "the database $kept inside the app's PostgreSQL"
        } finally {
            staged.deleteIfExists()
        }
    }

    /** Refuses [staged] unless it starts as pg_dump's custom format does: "PGDMP" (pg_backup_archiver.c, WriteHead). */
    private fun refuseWhatIsNoArchive(staged: Path) {
        val header = Files.newInputStream(staged).use { it.readNBytes(MAGIC.size) }
        if (!header.contentEquals(MAGIC)) refuse("The file is not a PostgreSQL backup of this app.")
    }

    /**
     * Refuses an archive of [size] bytes when the cluster's disk has too little room to restore it:
     * pg_dump compresses, so the restored database, its indexes and the write-ahead log the restore
     * writes before a checkpoint recycles it take several times the archive.
     */
    private fun refuseWithoutRoom(size: Long) {
        val needed = ROOM_PER_BYTE * size + SLACK
        val free = freeSpace()
        if (free < needed) {
            throw RestoreNoRoom(
                "Restoring this backup needs about ${needed / MB} MB free on the disk the app keeps its data on, " +
                    "and it has ${free / MB} MB. Free some space, then restore it.",
            )
        }
    }

    /**
     * Holds the app's pool off the live database while the swap renames it, until the answer is
     * closed: suspended, a request waiting for a connection, with no timeout, rather than failing
     * (HikariCP's allowPoolSuspension, https://github.com/brettwooldridge/HikariCP); its idle
     * connections closed, and those in use closed as they are given back. The pool's counters are for
     * monitoring alone, so the wait for those in use is a courtesy: the swap ends any session left.
     */
    private fun pausePool(): AutoCloseable {
        val pool = pool() ?: return AutoCloseable {}
        pool.suspendPool()
        // Suspended, the pool is let go again on any failure, so no request waits on it for ever.
        runCatching {
            pool.softEvictConnections()
            val deadline = System.nanoTime() + GIVE_BACK.toNanos()
            while (pool.activeConnections > 0 && System.nanoTime() < deadline) Thread.sleep(POLL.toMillis())
        }.onFailure { failure ->
            runCatching { pool.resumePool() }.onFailure(failure::addSuppressed)
            if (failure is InterruptedException) Thread.currentThread().interrupt()
            throw RestoreBlocked(
                "The app couldn't hold its connections off the database, so nothing was changed: ${failure.message}. " +
                    "Try again.",
                failure,
            )
        }
        return AutoCloseable {
            try {
                pool.softEvictConnections()
            } finally {
                pool.resumePool()
            }
        }
    }

    private companion object {
        val log = LoggerFactory.getLogger(PostgresBackups::class.java)
        const val KEEP = 3
        const val MB = 1L shl 20

        /** The room a restore needs per byte of the compressed archive, and a margin besides. */
        const val ROOM_PER_BYTE = 4L
        const val SLACK = 64 * MB
        val GIVE_BACK: Duration = Duration.ofSeconds(5)
        val POLL: Duration = Duration.ofMillis(20)
        val MAGIC = "PGDMP".toByteArray(Charsets.US_ASCII)
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/ArchiveChecks.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

import com.initech.desk.database.AppDatabase
import com.initech.desk.database.EmbeddedPostgres
import com.initech.desk.database.ToolFailed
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
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/StagedMigration.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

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
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/BackupController.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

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
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/BackupProperties.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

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
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/backup/DataRestored.kt <<'SCAFFOLD_EOF'
package com.initech.desk.backup

/**
 * Published once a restore has replaced the live data (skrymer-ai ADR 0035). Anything that keeps the
 * database's data in memory, such as the API key's hash, listens for it and reads the data again.
 */
data object DataRestored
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
# A free port for every app the tests start, not application.properties' fixed one, which the running
# app holds. An imported file outranks the file importing it, though not classpath:/config/ or a
# profile's file, so neither may set server.port; SpringApplicationBuilder's properties() would not
# do: it sets default properties, which every file outranks
# (https://docs.spring.io/spring-boot/reference/features/external-config.html).
server.port=0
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

/** The example endpoint, `GET /api/greetings`, which the UI calls through the client generated from openapi.json. */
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
- `pnpm test` runs the unit tests; `pnpm test:e2e` packages the app and drives it with Playwright. On Linux with xvfb installed (`sudo apt install xvfb`) the tests run on a virtual display, so no window opens on your screen and your clipboard stays as it is; `DESKTOP_E2E_HEADED=1 pnpm test:e2e` runs them on your screen, as Playwright's `--debug` and `--ui` need. Without xvfb they run on your screen, and where there is no display either, the run stops.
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
| `DESKTOP_DEV_URL`      | `src/main/port.ts`                                                                  | The SPA's dev server, in attach mode.                                                                                                              |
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

The shell makes two new 256-bit tokens each time it spawns the backend and passes them in the backend's environment (`APP_LOCALAPI_UITOKEN`, `APP_LOCALAPI_SHELLTOKEN`), never on the command line, where `ps` shows it. Environment variables outrank every properties file, so no profile can replace them, and the shell passes on no `SPRING_*` variable. It adds the **UI token** to each `/api` call it forwards for the renderer, which never sees it. The **shell token** goes only on the main process's own calls, and only it reaches the API key's endpoints (`/api/auth/**`) and backup and restore's (`/api/backup`), which the shell never forwards either.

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

## Backing up and restoring

**File ▸ Back up…** saves all the app's data to a file you choose; **File ▸ Restore…** replaces all of it with a backup you choose, once you have confirmed. Both work while the app runs (skrymer-ai ADR 0035, ADR 0039). The shell asks the backend with its own token, `GET /api/backup/limits` first for the backup's file extension, where a restore keeps the data it replaces, and the restore's size limit, then `GET /api/backup` for a backup, and `PUT /api/backup` with the file's bytes for a restore (`backend/src/main/kotlin/<package>/backup/`), and no file path ever crosses HTTP. The shell holds nothing of the database: the backend answers for it. Only the shell token reaches these endpoints: the renderer's calls are refused, and so is the API key, for now, since a restore replaces everything.

- **A backup** is `pg_dump --format=custom` of the live database, the bundled `pg_dump` given its password in a file only you can read, never on its command line. It reads one snapshot, so the app keeps serving and writing meanwhile, and every table is in it, a new one included, with no code to add. It is compressed, staged in the temporary folder, `app.backup.staging-dir` to change it, then sent and deleted. A name typed without an extension is saved as `.dump`.
- **A restore** first checks the file's size against the backend's limit, sending nothing when it is over. The backend stages the upload and refuses it, the data untouched, unless it is a custom-format archive (its `PGDMP` header) that this `pg_restore` can read: one from a newer PostgreSQL is refused, saying so, as is one the disk lacks room for, about four times the file and 64 MB. It restores the archive into a staging database, `app_restore_<n>`, as a role made for it that is no superuser, in one transaction that stops at the first error, so whatever SQL the file carries can't reach the rest of the server: a statement only a superuser may run, such as an event trigger, fails it. One whose Flyway history this app doesn't know, or from a newer version of the app, is refused; an older one is migrated to this app's schema, and refused when a migration fails on its data; one whose schema, migrated, isn't this app's database's to the letter (a function, trigger, default or table this app doesn't have, or has otherwise) is refused, naming what differs. Only then is the staging database given to the app's user and swapped in: the backend holds its connection pool, ends what sessions are left on the live database, and renames the two, keeping the live one as the database `before_restore_<time>` inside the app's PostgreSQL, the last three kept. Requests made meanwhile wait, and never see half of it. If the app dies mid-swap, the next start finishes it. A small window says it is restoring meanwhile, and the main window reloads on the restored data.
- **The safety copies** are databases, not files: the menu restores only a backup file, so to go back to one, back it up while it is live, which means a restore. They take room inside the cluster, and an upgrade to a new major version of PostgreSQL carries over only the live database, so they go with it.
- **The size limit** is 1 GB, `app.backup.max-restore-size`.

Never run `pg_dump`, `pg_restore` or `psql` against the app's server by hand, nor copy `<data folder>/postgres` while the app runs: back up from the menu, or quit the app first.

## The database

The backend keeps its data in PostgreSQL 18, which it runs itself: no server to install, and no container (skrymer-ai ADR 0037). As it starts, before any connection, it starts `postgres` as its own child process, from the binaries in `resources/postgres` (`DESKTOP_POSTGRES_DIR`), on the cluster in `<data folder>/postgres/data`, made with `initdb` on the first start. The server listens on `127.0.0.1` alone, on a free port, with no Unix socket, and every connection needs the password generated with the cluster, in `<data folder>/postgres/password`, which only you can read. The backend stops it with a fast shutdown once its connections have closed, and the shell sends whatever is left of the backend's processes `SIGTERM` once Java has exited, so a crashed backend leaves no server running. A server a crash left behind is stopped on the next start; one another running copy of the app serves is refused.

- **Never `pg_ctl`.** It starts a server of its own that outlives the app. The backend starts `postgres` itself, and its log of the current run is `<data folder>/postgres/postgres.log`.
- **Linux on glibc 2.36 or newer**, such as Debian 12, Ubuntu 24.04 or Fedora 37: the binaries are [theseus-rs's portable build](https://github.com/theseus-rs/postgresql-binaries), made on Debian 12, and the shell says so before it starts on an older one.
- **Never touch `data`, `runtime` or `upgrade` in `<data folder>/postgres` by hand.** `runtime/<major>` is the copy of this version's server that a later version of the app reads your data with to upgrade it; the rest is the cluster and an upgrade's work.
- **Backup and restore** are in the File menu, through the `pg_dump` and `pg_restore` the app ships: see [Backing up and restoring](#backing-up-and-restoring).
- **Licences.** `resources/postgres` holds PostgreSQL's `COPYRIGHT`, the build's `LICENSE`, and the Debian copyright files of the libraries it ships in `dependency-notices/`. The build leaves out `psql`, which links GNU readline, and PL/Python, which loads libpython.

### When an update brings a new major version of PostgreSQL

Your data is upgraded on the first start of the new version, behind a splash that says "Upgrading your data to PostgreSQL N…" (skrymer-ai ADR 0038). The backend starts the old version's server from `runtime/<old major>`, dumps your data with the new `pg_dump`, restores it into a new cluster with `pg_restore` in one transaction, carries the database's settings (`ALTER DATABASE … SET`, `ALTER ROLE … SET`), checks every table's row count, the sequences, Flyway's history and those settings match, and only then swaps the new cluster in, keeping the old one as `data.pg<old major>-<time>`. The old data and its server are deleted once a later start is fully up; a start that fails first keeps them. The upgrade's log is `<data folder>/postgres/upgrade.log`.

- **Your old data is never changed.** If the app is killed mid-upgrade, the next start finishes or redoes it. If the upgrade fails, the failure window says so with the log's path, and restarting tries again.
- **A step that hangs is stopped.** If `pg_dump` or `pg_restore` makes no progress for three minutes, the upgrade stops it and fails as above; the splash waits only while the backend keeps saying it is upgrading.
- **One copy of the app at a time.** A second backend on the same data folder is refused, and the failure window says to close the other one.
- **It needs room**: about three times your data's size plus 71 MB for the copy of the new PostgreSQL, free on the same disk. With less, the failure window says how much is needed, and your data is untouched.
- **Any skipped versions are fine**: one upgrade brings data from any version of the app on PostgreSQL 18 or later.
- **A newer major's data**, as you find it running an older version of the app, can't be read: the backend refuses it, the failure window says to run the version that made it, and the data is left as it was.

To bump the major the app ships, change the pinned binaries in `build.gradle.kts` (`postgresqlBinaries`) and move the old pin to `previousPostgresqlBinaries`, whose tests prove the upgrade from it; nothing else changes.

The backend is built, run and tested on x86_64 Linux alone: the binaries are built for nothing else, and the build says so elsewhere. The backend's build downloads the binaries once into Gradle's cache, checked against their pinned SHA-256, into `backend/build/postgresql`, which bootRun, the tests and jOOQ's code generation run from too.

## When something goes wrong

A splash shows until the backend is healthy. If it can't start (its port is taken, Java or its jar is missing, its database can't start, its data can't be upgraded or is a newer major version's, it exits, or it isn't healthy within two minutes) or it stops later, the shell shows its failure window: the reason, what to do about it, the backend's last log lines, the full log's path, and Restart and Quit. Restart starts the backend again behind the splash; nothing restarts on its own.
The backend's output goes to `backend.log`, and the shell's own events to `desktop.log`, both in the log folder above. Each file is moved aside once it reaches 5 MB, as `.1` and `.2`, so three of each are kept. Writes are held for at most 250 ms and flushed when the shell quits or crashes. In attach mode the backend's output stays in the `just up` terminal, and the failure window says so.

The failure page runs no script. Its preload wires the two buttons to two IPC messages, and the main process acts on one only when it comes from the failure window, at its own `app://failure` origin. The API key window is built the same way, at `app://api-key`.

## The sandbox

Every window is sandboxed, context-isolated, without Node, under a Content Security Policy of its own origin only. The SPA's page also allows a style element carrying the fresh nonce the shell names in it, which `src/main.tsx` hands to get-nonce for Radix and the like to read. On a Linux machine where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 on) and Electron's `chrome-sandbox` isn't setuid root, Chromium's sandbox can't start, so the scripts pass `--no-sandbox` there, never on CI, whose job lifts the restriction instead.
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

The backend's code, under `backend/src/main/kotlin/com/initech/desk/`:

- `database/`: the embedded PostgreSQL the backend starts and stops, its upgrade, and the restore's swap.
- `backup/`: File ▸ Back up… and File ▸ Restore…, behind `/api/backup`.
- `orders/`: the orders module.
SCAFFOLD_EOF
