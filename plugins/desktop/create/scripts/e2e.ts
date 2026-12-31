import { spawnSync } from "node:child_process"
import { onDisplay, virtualDisplay } from "./display.ts"
import { buildFor, UNPACKAGED_NOTE } from "./packaged.ts"
import { run } from "./run.ts"

// Chosen first, so a machine with no display to run on stops before anything is built.
const { virtual, note } = onDisplay({
  platform: process.platform,
  env: process.env,
  xvfb: spawnSync("Xvfb", ["-help"]).error === undefined,
})
// The end-to-end tests drive the packaged app, unpacked into dist/ and packed first; or the app
// DESKTOP_E2E_EXECUTABLE names, already built, such as an installed one; or, off Linux, where the
// app isn't packaged yet, the unpackaged built app.
const build = buildFor(process.env, process.platform)
if (!build)
  console.log(
    `Driving ${process.env.DESKTOP_E2E_EXECUTABLE}, as it is: nothing is built`
  )
else {
  if (process.platform !== "linux") console.log(UNPACKAGED_NOTE)
  run(process.execPath, build)
}
// <postgres>
// The upgrade's test starts the app on the previous major's PostgreSQL first, which the backend's
// build downloads, pinned, beside the one the app ships, for x86_64 Linux alone (skrymer-ai ADR 0038).
// Driving an app already built builds nothing, the download included: the test then skips, saying why.
if (build && process.platform === "linux" && process.arch === "x64")
  run("./gradlew", ["previousPostgresqlBinaries"], { cwd: "../backend" })
// </postgres>
if (note) console.log(note)
run(
  "pnpm",
  [
    "exec",
    "playwright",
    "test",
    "--config",
    "e2e.config.ts",
    ...process.argv.slice(2),
  ],
  { env: virtual ? await virtualDisplay(process.env) : process.env }
)
