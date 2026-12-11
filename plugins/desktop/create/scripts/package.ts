import { run } from "./run.ts"

// The app packaged as it ships (skrymer-ai ADR 0032): every part built, the runtime, the backend and
// the SPA staged in bundle/, then electron-builder, whose afterPack hook trains the AOT cache. Its
// arguments go to electron-builder, such as --dir for the unpacked app alone. Nothing is published.
run(process.execPath, ["scripts/build-all.ts"])
run(process.execPath, ["scripts/bundle.ts"])
run("pnpm", [
  "exec",
  "electron-builder",
  "--publish",
  "never",
  ...process.argv.slice(2),
])
