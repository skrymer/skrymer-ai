import { onDisplay } from "./display.ts"
import { buildFor, UNPACKAGED_NOTE } from "./packaged.ts"
import { run } from "./run.ts"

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
const [command, ...args] = onDisplay(
  [
    "pnpm",
    "exec",
    "playwright",
    "test",
    "--config",
    "e2e.config.ts",
    ...process.argv.slice(2),
  ],
  { platform: process.platform, env: process.env }
)
run(command!, args)
