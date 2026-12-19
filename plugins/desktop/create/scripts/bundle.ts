import { spawnSync } from "node:child_process"
// <sqlite>
import { copyFileSync, cpSync, mkdirSync, readdirSync, rmSync } from "node:fs"
// </sqlite>
// <postgres>
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs"
// </postgres>
import { join } from "node:path"
import { bootJarIn } from "../src/main/settings.ts"
import { run } from "./run.ts"
import { jdepsArgs, jdkMajor, jlinkArgs, runtimeModules } from "./runtime.ts"

// Stages what electron-builder copies into the app's resources (skrymer-ai ADR 0032): bundle/backend,
// the boot jar extracted as the AOT cache needs it; bundle/runtime, a Java runtime jlinked to the
// modules the backend needs; and bundle/frontend, the built SPA.
// <postgres>
// bundle/postgres is the PostgreSQL the backend runs its database from, as its build downloaded and
// trimmed it (skrymer-ai ADR 0037).
// </postgres>
// The JDK is JAVA_HOME's, else the PATH's, as mise pins it.
const jdk = (tool: string) =>
  process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", tool) : tool

/** What [tool] prints for [args], failing the bundle when it fails. */
function output(tool: string, args: string[]): string {
  const result = spawnSync(jdk(tool), args, { encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(`${tool} failed: ${result.stderr || result.stdout}`)
  return result.stdout
}

jdkMajor(output("jlink", ["--version"]))
const libs = "../backend/build/libs"
const boot = bootJarIn(readdirSync(libs))
if (!boot)
  throw new Error(`no boot jar in ${libs}: run ./gradlew bootJar in backend/`)
rmSync("bundle", { recursive: true, force: true })
mkdirSync("bundle/stage", { recursive: true })

// The jar extracted, app.jar naming its libraries in lib/: the cache needs a classpath of plain
// jars (https://docs.spring.io/spring-boot/reference/packaging/aot-cache.html).
copyFileSync(join(libs, boot), "bundle/stage/app.jar")
run(jdk("java"), [
  "-Djarmode=tools",
  "-jar",
  "bundle/stage/app.jar",
  "extract",
  "--destination",
  "bundle/backend",
])
rmSync("bundle/stage", { recursive: true })

// The runtime: the JDK modules jdeps finds the jar and every library need, with the floor it can't see.
const lib = "bundle/backend/lib"
const jars = [
  "bundle/backend/app.jar",
  ...readdirSync(lib)
    .filter((name) => name.endsWith(".jar"))
    .map((name) => join(lib, name)),
]
const modules = runtimeModules(output("jdeps", jdepsArgs(lib, jars)))
console.log(`Linking a runtime of ${modules.join(", ")}`)
run(jdk("jlink"), jlinkArgs(modules, "bundle/runtime"))

cpSync("../frontend/dist", "bundle/frontend", { recursive: true })
// <postgres>
const postgres = "../backend/build/postgresql"
if (!existsSync(join(postgres, "bin", "postgres")))
  throw new Error(
    `no PostgreSQL in ${postgres}: run ./gradlew postgresqlBinaries in backend/`
  )
cpSync(postgres, "bundle/postgres", { recursive: true })
// </postgres>
