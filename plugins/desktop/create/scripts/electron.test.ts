import { readFileSync } from "node:fs"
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
