import { onDisplay } from "./display.ts"
import { run } from "./run.ts"

// The end-to-end tests drive the built app: every part built first.
run(process.execPath, ["scripts/build-all.ts"])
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
