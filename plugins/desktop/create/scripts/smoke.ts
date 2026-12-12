import { spawnSync, type SpawnSyncOptions } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import {
  debMode,
  installersIn,
  sandboxRestriction,
  smokedExecutables,
} from "./installers.ts"

// The end-to-end tests, driven against the installers `pnpm package` built (skrymer-ai ADR 0033), so
// what a user installs is proved to start on its bundled runtime with the AOT cache: the AppImage,
// extracted with --appimage-extract, and the deb, installed with apt on CI, where sudo asks no password,
// else extracted with dpkg-deb. Its arguments go to Playwright, such as --grep for one test.

/** Runs [command] with [args], output passed on, throwing when it fails, so what was set up is undone. */
function step(command: string, args: string[], options: SpawnSyncOptions = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} exited ${result.status}`)
}

/** The end-to-end tests against [executable], as [what]. */
function drive(executable: string, what: string) {
  console.log(`\nDriving the ${what}: ${executable}`)
  step(process.execPath, ["scripts/e2e.ts", ...process.argv.slice(2)], {
    env: { ...process.env, DESKTOP_E2E_EXECUTABLE: executable },
  })
}

const USERNS = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns"

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  name: string
  productName?: string
  version: string
}
const { appImage, deb } = installersIn(readdirSync("dist"), {
  productName: pkg.productName ?? pkg.name,
  name: pkg.name,
  version: pkg.version,
})
const scratch = mkdtempSync(join(tmpdir(), "desktop-smoke-"))
const sudo = spawnSync("sudo", ["-n", "true"]).status === 0
const mode = debMode({ ci: Boolean(process.env.CI), sudo })
try {
  // The AppImage's own files, as its runtime mounts them, without FUSE, which a runner may lack.
  step(resolve("dist", appImage), ["--appimage-extract"], {
    cwd: scratch,
    stdio: ["ignore", "ignore", "inherit"],
  })
  const debFolder = () => readdirSync(join(scratch, "deb", "opt"))[0]!
  if (mode === "install") {
    step("sudo", [
      "apt-get",
      "install",
      "--yes",
      "--no-install-recommends",
      resolve("dist", deb),
    ])
  } else {
    console.log(
      "The deb is extracted, not installed: installing it takes sudo without a password, as on CI."
    )
    step("dpkg-deb", ["-x", resolve("dist", deb), join(scratch, "deb")])
  }
  const executables = smokedExecutables({
    scratch,
    name: pkg.name,
    debFolder: mode === "install" ? "" : debFolder(),
  })
  drive(executables.appImage, "AppImage, extracted")
  const current = existsSync(USERNS)
    ? readFileSync(USERNS, "utf8").trim()
    : null
  const restriction = sandboxRestriction(mode, current)
  if (restriction)
    step("sudo", [
      "sysctl",
      "-w",
      `kernel.apparmor_restrict_unprivileged_userns=${restriction}`,
    ])
  try {
    drive(
      mode === "install" ? executables.installed : executables.extracted,
      mode === "install"
        ? "deb, installed, with AppArmor's restriction on user namespaces on"
        : "deb, extracted"
    )
  } finally {
    if (restriction)
      step("sudo", [
        "sysctl",
        "-w",
        `kernel.apparmor_restrict_unprivileged_userns=${current}`,
      ])
  }
} catch (error) {
  console.error(`smoke: ${(error as Error).message}`)
  process.exitCode = 1
} finally {
  if (mode === "install")
    spawnSync("sudo", ["apt-get", "remove", "--yes", pkg.name], {
      stdio: "inherit",
    })
  rmSync(scratch, { recursive: true, force: true })
}
