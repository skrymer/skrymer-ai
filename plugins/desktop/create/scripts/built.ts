import electron from "electron"
import { packageName, packagedApp, UNPACKAGED_NOTE } from "./packaged.ts"
import { run } from "./run.ts"
import { sandboxArgs, thisMachine } from "./sandbox.ts"

// The app as it ships: every part built and packed, then the packaged app, spawning the backend on
// its bundled runtime. Off Linux, where the app isn't packaged yet, every part built, then the shell
// spawning the backend's jar on the machine's JDK.
const app = packagedApp(packageName(), process.platform)
if (app) {
  run(process.execPath, ["scripts/package.ts", "--dir"])
  run(app.executable, sandboxArgs(thisMachine(app.executable)))
} else {
  console.log(UNPACKAGED_NOTE)
  run(process.execPath, ["scripts/build-all.ts"])
  const executable = electron as unknown as string
  run(executable, [...sandboxArgs(thisMachine(executable)), "."], {
    env: { ...process.env, DESKTOP_BACKEND: "spawn" },
  })
}
