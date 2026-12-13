import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ChildProcess } from "node:child_process"
import {
  healthUrl,
  signalGroup,
  spawnBackend,
  stopBackend,
  waitForHealth,
} from "../src/main/backend.ts"
import { bearer, tokensFor } from "../src/main/token.ts"
import { median, startedIn, startupArgs } from "./aot.ts"
import { packageName, packagedApp } from "./packaged.ts"

// Measures how fast the packaged app's backend starts with its AOT cache and without: each run spawns
// the bundled runtime on a fresh data folder and a free port, timed until health answers UP, beside
// the time Spring logs. A cached run demands the cache, so one the JVM rejects fails rather than
// being timed as cached. Run `pnpm package --dir` first; `pnpm startup [runs]` takes 5 runs of each.
const runs = Number(process.argv[2] ?? 5)
const app = packagedApp(packageName(), process.platform)
if (!app)
  throw new Error(
    "startup measures the packaged app's bundled runtime and AOT cache, and the app is packaged for Linux only"
  )
const { resources } = app
const java = join(resources, "runtime", "bin", "java")
const jar = join(resources, "backend", "app.jar")
const aotCache = join(resources, "backend", "app.aot")
// <postgres>
const postgres = join(resources, "postgres")
// </postgres>
if (!existsSync(aotCache))
  throw new Error(
    `no packaged app with its cache at ${resources}: run pnpm package --dir first`
  )

/** A loopback port nothing listens on now. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer()
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

/** The backend being measured, killed with its process group should the run be interrupted. */
let current: ChildProcess | undefined
process.once("SIGINT", () => {
  if (current) signalGroup(current, "SIGKILL")
  process.exit(130)
})

/** One start, with the cache or without: the milliseconds to health UP, and Spring's own. */
async function start(cached: boolean) {
  const dataDir = mkdtempSync(join(tmpdir(), "desktop-startup-"))
  const port = await freePort()
  let log = ""
  let ended: string | null = null
  // Health is behind a token, as the app's shell asks for it with its own.
  const tokens = tokensFor("spawn")
  const began = performance.now()
  const child = spawnBackend(
    java,
    startupArgs({
      jar,
      aotCache,
      dataDir,
      port,
      cached,
      // <postgres>
      postgres,
      // </postgres>
    }),
    tokens
  )
  current = child
  child.once("error", (error) => (ended = `java failed: ${error.message}`))
  child.once(
    "exit",
    (code, signal) =>
      (ended = `the ${cached ? "cached" : "uncached"} backend exited (${signal ?? `exit code ${code}`}) before it was healthy:\n${log}`)
  )
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (chunk) => (log += chunk))
  try {
    await waitForHealth(healthUrl(port), {
      everyMs: 20,
      failed: () => ended,
      headers: bearer(tokens.shell),
    })
    return {
      health: Math.round(performance.now() - began),
      spring: startedIn(log),
    }
  } finally {
    await stopBackend(child)
    current = undefined
    rmSync(dataDir, { recursive: true, force: true })
  }
}

const results = {
  cached: [] as Awaited<ReturnType<typeof start>>[],
  uncached: [] as Awaited<ReturnType<typeof start>>[],
}
// Alternated, so neither mode gets the warmer disk cache.
for (let run = 0; run < runs; run++) {
  results.cached.push(await start(true))
  results.uncached.push(await start(false))
}
for (const [mode, starts] of Object.entries(results)) {
  const health = starts.map(({ health }) => health)
  const spring = starts.flatMap(({ spring }) =>
    spring === undefined ? [] : [spring]
  )
  console.log(
    `${mode.padEnd(8)} health UP: median ${median(health)} ms (${health.join(", ")}); Spring's "Started in": median ${median(spring)} ms (${spring.join(", ")})`
  )
}
