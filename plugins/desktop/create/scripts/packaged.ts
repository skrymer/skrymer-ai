import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync, realpathSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { dirname, join, resolve } from "node:path"

/** Why the app runs unpackaged off Linux, said wherever the packaged app would run. */
export const UNPACKAGED_NOTE =
  "The app is packaged for Linux only: off Linux this runs the unpackaged built app instead, spawning the backend's jar on the JDK in JAVA_HOME or on the PATH, with no bundled runtime or AOT cache."

/** The name in the package.json in [root], which electron-builder names the app's executable for. */
export const packageName = (root = "."): string =>
  (
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      name: string
    }
  ).name

/**
 * Electron's resourcesPath in a packed app in [appOutDir] for [platform]: beside the executable
 * on Linux and Windows, inside the .app named [productFilename] on a Mac
 * (https://www.electron.build/contents#extraresources).
 */
export const resourcesIn = (
  appOutDir: string,
  platform: string,
  productFilename: string
) =>
  platform === "darwin"
    ? join(appOutDir, `${productFilename}.app`, "Contents", "Resources")
    : join(appOutDir, "resources")

/** The resources of the packed app whose executable is [executable]: Contents/Resources from Contents/MacOS on a Mac. */
const resourcesBeside = (executable: string, platform: string) =>
  platform === "darwin"
    ? join(dirname(executable), "..", "Resources")
    : join(dirname(executable), "resources")

/**
 * The app electron-builder's --dir packs for the package [name] on [platform]: its executable,
 * named for the package in lower case (electron-builder's Linux default), and its resources.
 * None off Linux, where the app isn't packaged: it ships for Linux only.
 */
export function packagedApp(name: string, platform: NodeJS.Platform) {
  if (platform !== "linux") return null
  const dir = join("dist", "linux-unpacked")
  return {
    executable: join(dir, name.toLowerCase()),
    resources: resourcesIn(dir, platform, name),
  }
}

/** The app the end-to-end tests drive: a packaged one, or off Linux the unpackaged built app. */
export type AppUnderTest =
  | { packaged: true; executable: string; resources: string }
  | { packaged: false; note: string }

/**
 * The app in [root], the package [name], the end-to-end tests drive on [platform]: DESKTOP_E2E_EXECUTABLE's in [env],
 * such as an installed app's, else the one `pnpm test:e2e` packs into dist/. The executable's
 * links are followed, so its resources are found beside the real file. Off Linux, with none named,
 * it is the unpackaged built app.
 */
export function appUnderTest({
  root,
  name,
  platform,
  env,
  realpath = realpathSync,
}: {
  root: string
  name: string
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  realpath?: (path: string) => string
}): AppUnderTest {
  const named = env.DESKTOP_E2E_EXECUTABLE
  const app = packagedApp(name, platform)
  if (!named && !app) return { packaged: false, note: UNPACKAGED_NOTE }
  const executable = realpath(resolve(root, named ?? app!.executable))
  return {
    packaged: true,
    executable,
    resources: resourcesBeside(executable, platform),
  }
}

/**
 * The script, with its arguments, that builds the app the end-to-end tests drive: none for
 * DESKTOP_E2E_EXECUTABLE's in [env], already built; packaging on Linux; every part built elsewhere.
 */
export function buildFor(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform
): string[] | null {
  if (env.DESKTOP_E2E_EXECUTABLE) return null
  return platform === "linux"
    ? ["scripts/package.ts", "--dir"]
    : ["scripts/build-all.ts"]
}

/** electron-builder's Arch, by its number, as Node names the architecture (https://www.electron.build/app-builder-lib.Interface.AfterPackContext). */
const ARCHES = ["ia32", "x64", "arm", "arm64", "universal"]

/**
 * Refuses a pack for another platform or architecture than [here]'s: the AOT cache is trained by
 * running the runtime the app ships, so the app is packed where it runs.
 */
export function packedHere(
  pack: { platform: string; arch: number },
  here: { platform: string; arch: string }
) {
  if (pack.platform !== here.platform)
    throw new Error(
      `the AOT cache is trained on the bundled runtime, so a ${pack.platform} app is packaged on ${pack.platform}, not ${here.platform}`
    )
  const arch = ARCHES[pack.arch] ?? String(pack.arch)
  if (arch !== here.arch)
    throw new Error(
      `the AOT cache is trained on the bundled runtime, so ${/^[aeiou]/.test(arch) ? "an" : "a"} ${arch} app is packaged on ${arch}, not ${here.arch}`
    )
}

/** How long a run's process group may take to be gone once it is killed, and how often that is checked. */
const GROUP_GONE_MS = 10_000
const GROUP_POLL_MS = 20

/** What a run in a group of its own ended with. */
export type GroupRun = {
  status: number | null
  signal: NodeJS.Signals | null
  output: string
  timedOut: boolean
}

/**
 * Runs [command] with [args] as the leader of a process group of its own, its output and errors
 * together, and resolves once it has exited and nothing is left in its group: after [timeoutMs] the
 * whole group is killed, and once it has exited, whatever it left in the group is too, so a server it
 * started never outlives it, nor runs on while its data folder is deleted.
 */
export async function runInGroup(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<GroupRun> {
  const child = spawn(command, args, {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => (output += chunk.toString()))
  const closed = once(child, "close")
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    killGroup(child.pid!)
  }, timeoutMs)
  const [status, signal] = (await once(child, "exit")) as [
    number | null,
    NodeJS.Signals | null,
  ]
  clearTimeout(timer)
  killGroup(child.pid!)
  await groupGone(child.pid!)
  await closed
  return { status, signal, output, timedOut }
}

/** SIGKILLs the process group [pid] leads, if anything is left in it. */
function killGroup(pid: number) {
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    // The group is empty.
  }
}

/** Resolves once nothing is left in the process group [pid] leads, failing if something is after [GROUP_GONE_MS]. */
async function groupGone(pid: number) {
  const deadline = Date.now() + GROUP_GONE_MS
  for (;;) {
    try {
      process.kill(-pid, 0)
    } catch {
      return
    }
    if (Date.now() > deadline)
      throw new Error(
        `process group ${pid} was still running ${GROUP_GONE_MS / 1000}s after it was killed`
      )
    await sleep(GROUP_POLL_MS)
  }
}
