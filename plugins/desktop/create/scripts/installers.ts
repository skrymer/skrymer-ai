import { join } from "node:path"

/** Where `pnpm package --dir` packs the app, and the installers are built from (electron-builder's Linux default). */
export const UNPACKED = join("dist", "linux-unpacked")

/** One electron-builder run: its arguments, after `--publish never`, and the environment it adds. */
export type BuilderRun = { args: string[]; env: Record<string, string> }

/**
 * What `pnpm package [args]` does (skrymer-ai ADR 0033): whether it builds every part first, and its
 * electron-builder runs. The app is packed into dist/linux-unpacked first, which trains the AOT cache
 * there; then the AppImage and the deb are built from that folder (`--prepackaged`). The JVM uses the
 * cache only while the jars keep their modification times. electron-builder copies the app into the
 * AppImage's stage, dist/__appImage-<arch>, resetting them, unless USE_HARD_LINKS links each file
 * instead (builder-util's copyDir), which keeps them; the stage is beside the packed app, on its
 * disk, so a link never crosses one. The deb's fpm keeps them either way. `--dir` builds and packs
 * the app alone; `--prepackaged` builds the installers alone, from the app already packed.
 */
export function builderRuns(args: string[]): {
  build: boolean
  runs: BuilderRun[]
} {
  const dir = args.includes("--dir")
  const at = args.indexOf("--prepackaged")
  const prepackaged = at >= 0
  if (dir && prepackaged)
    throw new Error(
      "--dir packs the app without the installers, and --prepackaged builds the installers without packing it: pass one, or neither for both"
    )
  const folder = args[at + 1]
  if (prepackaged && folder !== undefined && !folder.startsWith("-"))
    throw new Error(
      `--prepackaged takes no folder: it builds the installers from ${UNPACKED}, not ${folder}`
    )
  const rest = args.filter((arg) => arg !== "--dir" && arg !== "--prepackaged")
  const pack = { args: ["--dir", ...rest], env: {} }
  const installers = {
    args: ["--prepackaged", UNPACKED, ...rest],
    env: { USE_HARD_LINKS: "true" },
  }
  if (dir) return { build: true, runs: [pack] }
  if (prepackaged) return { build: false, runs: [installers] }
  return { build: true, runs: [pack, installers] }
}

/** [text] matching itself in a regular expression. */
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The arch an AppImage's name carries, electron-builder's, none for x64. */
const APPIMAGE_ARCH = "(?:-(?:arm64|armv7l|i386))?"

/**
 * The AppImage and the deb of [version] among dist/'s [files], named exactly as electron-builder names
 * them: `<productName>-<version>[-<arch>].AppImage`, the arch left out for x64, and
 * `<name>_<version>_<arch>.deb`. Another version that starts the same, such as 1.0.10 for 1.0.1, or a
 * prerelease of it, is never taken.
 */
export function installersIn(
  files: string[],
  {
    productName,
    name,
    version,
  }: { productName: string; name: string; version: string }
) {
  const appImageName = new RegExp(
    `^${literal(productName)}-${literal(version)}${APPIMAGE_ARCH}\\.AppImage$`
  )
  const debName = new RegExp(
    `^${literal(name)}_${literal(version)}_[a-z0-9]+\\.deb$`
  )
  const appImage = files.find((file) => appImageName.test(file))
  const deb = files.find((file) => debName.test(file))
  if (!appImage || !deb)
    throw new Error(
      `no AppImage or deb of ${version} in dist/: run pnpm package, or pnpm package --prepackaged after pnpm test:e2e`
    )
  return { appImage, deb }
}

/**
 * How the deb is smoked: installed, as a user installs it, on CI where sudo asks no password, so its
 * after-install script and AppArmor profile run; else extracted, which needs no root.
 */
export const debMode = ({ ci, sudo }: { ci: boolean; sudo: boolean }) =>
  ci && sudo ? "install" : "extract"

/**
 * The executables the smoke drives, from the [scratch] folder the installers are extracted into: the
 * AppImage's tree, the link on the PATH an installed deb makes, and an extracted deb's folder under
 * opt/, [debFolder]. Each is the package [name] in lower case, electron-builder's Linux executable.
 */
export function smokedExecutables({
  scratch,
  name,
  debFolder,
}: {
  scratch: string
  name: string
  debFolder: string
}) {
  const executable = name.toLowerCase()
  return {
    appImage: join(scratch, "squashfs-root", executable),
    installed: join("/usr/bin", executable),
    extracted: join(scratch, "deb", "opt", debFolder, executable),
  }
}

/**
 * The value AppArmor's restriction on unprivileged user namespaces is set to for an installed deb's
 * run, from its [current] one, or null to leave it. Ubuntu 24.04 turns it on, and CI lifts it for
 * the other tests; turned back on, the profile the deb installs is what lets Chromium's sandbox
 * start, as on a user's machine (https://github.com/electron-userland/electron-builder/issues/8635).
 */
export const sandboxRestriction = (
  mode: "install" | "extract",
  current: string | null
) => (mode === "install" && current === "0" ? "1" : null)
