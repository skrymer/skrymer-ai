import { builderRuns } from "./installers.ts"
import { run } from "./run.ts"

// The app packaged as it ships (skrymer-ai ADR 0032, 0033): every part built, the runtime, the
// backend and the SPA staged in bundle/, then electron-builder packs the app into dist/linux-unpacked,
// its afterPack hook training the AOT cache, and builds the AppImage and the deb from it. --dir builds
// and packs the app alone; --prepackaged builds the installers alone, from the app already packed.
// Nothing is ever published: the release workflow attaches the installers to a GitHub release.
let plan: ReturnType<typeof builderRuns>
try {
  plan = builderRuns(process.argv.slice(2))
} catch (error) {
  console.error(`package: ${(error as Error).message}`)
  process.exit(2)
}
if (plan.build) {
  run(process.execPath, ["scripts/build-all.ts"])
  run(process.execPath, ["scripts/bundle.ts"])
}
for (const { args, env } of plan.runs)
  run("pnpm", ["exec", "electron-builder", "--publish", "never", ...args], {
    env: { ...process.env, ...env },
  })
