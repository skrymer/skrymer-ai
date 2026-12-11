import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

describe("Electron's package", () => {
  it("runs no install script, so pnpm's build-script policy needs no entry for it: it fetches its binary on first import", () => {
    // Given the Electron package installed
    const pkg = JSON.parse(
      readFileSync("node_modules/electron/package.json", "utf8")
    ) as { scripts?: Record<string, string> }

    // When its lifecycle scripts are read
    const lifecycle = ["preinstall", "install", "postinstall"].filter(
      (name) => pkg.scripts?.[name]
    )

    // Then it has none; one appearing in an upgrade needs allowBuilds in pnpm-workspace.yaml
    expect(lifecycle).toEqual([])
  })
})

describe("the installed packages' build scripts", () => {
  it("are electron-winstaller's alone, which pnpm-workspace.yaml denies: it only picks a 7-Zip for Windows' Squirrel installer", () => {
    // Given every package pnpm installed, and the workspace's build policy
    const store = "node_modules/.pnpm"
    const packages = readdirSync(store, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
      .flatMap((entry) => {
        const root = join(store, entry.name, "node_modules")
        return readdirSync(root).flatMap((name) =>
          name.startsWith("@")
            ? readdirSync(join(root, name)).map((scoped) =>
                join(root, name, scoped)
              )
            : [join(root, name)]
        )
      })
    const policy = readFileSync("pnpm-workspace.yaml", "utf8")

    // When the packages with an install script are listed
    const scripted = new Set(
      packages.flatMap((dir) => {
        try {
          const pkg = JSON.parse(
            readFileSync(join(dir, "package.json"), "utf8")
          ) as { name: string; scripts?: Record<string, string> }
          return ["preinstall", "install", "postinstall"].some(
            (name) => pkg.scripts?.[name]
          )
            ? [pkg.name]
            : []
        } catch {
          return []
        }
      })
    )

    // Then electron-winstaller is the only one, and it is denied; another needs a decision in allowBuilds
    expect([...scripted]).toEqual(["electron-winstaller"])
    expect(policy).toMatch(/^allowBuilds:\n {2}electron-winstaller: false$/m)
  })
})
