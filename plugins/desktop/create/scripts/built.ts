import electron from "electron"
import { run } from "./run.ts"
import { sandboxArgs, thisMachine } from "./sandbox.ts"

// The app as it ships: every part built, then the shell spawning the backend's jar.
run(process.execPath, ["scripts/build-all.ts"])
const executable = electron as unknown as string
run(executable, [...sandboxArgs(thisMachine(executable)), "."], {
  env: { ...process.env, DESKTOP_BACKEND: "spawn" },
})
