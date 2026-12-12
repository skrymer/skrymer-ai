import { accessSync, constants, existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkArgs, trainingArgs } from "./aot.ts"
import { packedHere, resourcesIn, runInGroup } from "./packaged.ts"

/** What electron-builder passes its afterPack hook, as far as it is read here (https://www.electron.build/docs/features/hooks). */
type PackContext = {
  appOutDir: string
  electronPlatformName: string
  /** electron-builder's Arch, a number: x64 is 1, arm64 is 3. */
  arch: number
  packager: { appInfo: { productFilename: string } }
}

/** How long a training run may take: a cold JVM starting the app once, with Flyway migrating. */
const TIMEOUT_MS = 180_000

/**
 * Runs the bundled [java] with [args] on a data folder of its own, in a process group of its own,
 * failing the build, with its output, when it fails. The folder is deleted only once nothing the run
 * started is left, so never under a server still running on it.
 */
async function runJava(
  java: string,
  args: (dataDir: string) => string[],
  what: string
) {
  const dataDir = mkdtempSync(join(tmpdir(), "desktop-aot-"))
  try {
    const result = await runInGroup(java, args(dataDir), TIMEOUT_MS)
    if (result.timedOut)
      throw new Error(
        `the AOT cache's ${what} took longer than ${TIMEOUT_MS / 1000}s:\n${result.output}`
      )
    if (result.status !== 0)
      throw new Error(
        `the AOT cache's ${what} failed (exit ${result.status ?? result.signal}):\n${result.output}`
      )
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
}

/**
 * electron-builder's afterPack hook: trains the backend's JVM AOT cache inside the packed app, on
 * the runtime it bundles, then checks the app starts on it (skrymer-ai ADR 0032). The cache is
 * only used with the same JDK build and the same jars, so it is made where the app ships from.
 * <postgres>
 * Each run starts the bundled PostgreSQL on its throwaway data folder, as the app starts it, and
 * the backend stops it before the run's exit (skrymer-ai ADR 0037).
 * </postgres>
 */
export default async function afterPack(context: PackContext) {
  packedHere(
    { platform: context.electronPlatformName, arch: context.arch },
    { platform: process.platform, arch: process.arch }
  )
  const resources = resourcesIn(
    context.appOutDir,
    context.electronPlatformName,
    context.packager.appInfo.productFilename
  )
  const java = join(resources, "runtime", "bin", "java")
  // The runtime starts processes through jspawnhelper, so both must have kept their executable bits.
  for (const file of [
    java,
    join(resources, "runtime", "lib", "jspawnhelper"),
  ]) {
    if (!existsSync(file))
      throw new Error(
        `the packed app has no ${file}: run scripts/bundle.ts before electron-builder`
      )
    accessSync(file, constants.X_OK)
  }
  const where = {
    jar: join(resources, "backend", "app.jar"),
    aotCache: join(resources, "backend", "app.aot"),
    // <postgres>
    postgres: join(resources, "postgres"),
    // </postgres>
  }
  // <postgres>
  // The backend starts its database from these, so they must have kept their executable bits too.
  for (const binary of ["postgres", "initdb"])
    accessSync(join(where.postgres, "bin", binary), constants.X_OK)
  // </postgres>
  console.log(`Training the AOT cache at ${where.aotCache}`)
  await runJava(
    java,
    (dataDir) => trainingArgs({ ...where, dataDir }),
    "training run"
  )
  await runJava(java, (dataDir) => checkArgs({ ...where, dataDir }), "check")
}
