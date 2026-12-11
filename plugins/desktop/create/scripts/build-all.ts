import { existsSync } from "node:fs"
import { run } from "./run.ts"

// Every part of the built app: the SPA, the backend's jar, then the shell.
if (!existsSync("../frontend/node_modules"))
  run("pnpm", ["install", "--frozen-lockfile"], { cwd: "../frontend" })
run("pnpm", ["build"], { cwd: "../frontend" })
run("./gradlew", ["bootJar"], { cwd: "../backend" })
run("pnpm", ["exec", "electron-vite", "build"])
