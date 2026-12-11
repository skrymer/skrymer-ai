import electron from "electron"
import { run } from "./run.ts"
import { sandboxArgs, thisMachine } from "./sandbox.ts"

// The shell in dev: attached to the backend `just up` runs, rendering the SPA from Vite's dev server.
const noSandbox = sandboxArgs(thisMachine(electron as unknown as string)).length
  ? ["--noSandbox"]
  : []
run("pnpm", ["exec", "electron-vite", "dev", ...noSandbox], {
  env: { ...process.env, DESKTOP_BACKEND: "attach" },
})
