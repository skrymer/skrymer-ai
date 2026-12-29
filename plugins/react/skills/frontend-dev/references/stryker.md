# StrykerJS: engine notes

`core:mutation-test` runs these through `mutation.mjs`. This page covers what the sweep
expects of the project, and the places Stryker is blind.

## What the sweep runs

By default it runs `pnpm exec stryker run --mutate <files> --reporters json,clear-text --cleanTempDir always` in the
stack root and reads `reports/mutation/mutation.json`. The scope is the changed `.ts`, `.tsx`,
`.js` and `.jsx` files under `src/` (or a Next.js, Remix or Expo app's `app/`, `pages/`,
`components/`, `hooks/`, `lib/` and `utils/`), minus tests and what the TDD gate ignores:
stories, generated files and test helpers. On npm, yarn or bun the command runs through that
package manager on its own; a project whose Stryker runs another way, or writes its report
elsewhere, names its own in the config (a `run` given there runs exactly as written):
`stacks: { react: { roots: [...], mutation: { run: [...'{targets}'...], report } } }`.

The project's `stryker.config.json` needs this, the TypeScript checker lines aside, which are optional:

```json
{
  "testRunner": "vitest",
  "plugins": ["@stryker-mutator/vitest-runner", "@stryker-mutator/typescript-checker"],
  "vitest": { "configFile": "vite.config.ts" },
  "checkers": ["typescript"],
  "tsconfigFile": "tsconfig.app.json",
  "concurrency": 2,
  "cleanTempDir": "always"
}
```

- **`plugins` must be listed explicitly.** pnpm's symlinked `node_modules` defeats Stryker's
  plugin discovery. Without the list you get "no TestRunner plugins were loaded".
- **The TypeScript checker is optional, and costs time.** It marks a mutant that doesn't type
  check as a CompileError instead of running the tests against it. Add
  `@stryker-mutator/typescript-checker` and point `tsconfigFile` at the tsconfig that includes
  `src/` (a Vite project's root tsconfig only holds references). If the sweep is too slow,
  drop it from `checkers` and `plugins` and drop `tsconfigFile`.
- **`vitest.configFile` names the file that holds the `test` block**: `vite.config.ts` in most
  Vite apps, `vitest.config.ts` where the project keeps one apart.
- **A file no unit test loads can't be swept alone**, such as the app's entry: Stryker ends with "No tests
  were executed". The sweep stops and says so. Check that no test of it exists, then test the change by hand.
- **`cleanTempDir: "always"` deletes Stryker's copies of the root after a failed run too.** A stopped
  run still leaves them in `.stryker-tmp/` (or the config's `tempDirName`). The next sweep clears
  them, and ESLint's `globalIgnores` must hold the folder, as must Vitest's `exclude` where its
  `include` reaches the folder.
- **Pin `concurrency` low.** The sweep runs Stryker under a 10G memory cap with no swap, and
  Stryker's default is a worker per core less one, each a Vitest runner with jsdom, plus a
  checker each when the TypeScript checker is on. Past the cap the run is killed, and the sweep
  reports that the engine wrote no report (exit 143). Start at 2 and raise it only while a
  sweep stays under the cap.

## Budget

Roughly a second per mutant with `vitest.related` scoping each mutant to its related tests.
A util is ~10–20 mutants and seconds. A component is tens of mutants. The whole surface is
many minutes, so always go through the scope.

## Gotchas

- **JSX mutates as code.** A conditional render (`{open && <Panel />}`) and a string literal
  in JSX are mutated, but markup and attributes mostly are not. A missing `aria-*` needs a
  component or e2e test. A wrong class or variant whose only effect is styling needs one only
  when an acceptance criterion, a domain rule or the design doc gives that styling meaning. The
  test then pins the distinction, the variant or token the element takes in each state, never a
  computed colour. With nothing giving it meaning, the triager rules it presentation only.
- **A Timeout is a kill**, usually an infinite loop or an effect that re-renders forever, and
  the sweep counts it as detected.
- **A dependency array survives as an equivalent mutant more often than not.** `[]` versus
  `[a]` only differs when a test changes `a` after mount. A survivor there is a real gap when
  the effect must re-run, so drive the change with `rerender` or a user action.
- **No mutator flags a normalising call that isn't there.** `fold(a).includes(fold(b))` scores
  the same as `a.includes(fold(b))`, so 100% on a normalise-then-compare function means
  nothing. That covers case folding, accent stripping, trimming, unit conversion and key
  canonicalisation. Use a fixture whose *stored* side needs the transform. `toLowerCase` ↔
  `toUpperCase` swaps are not equivalent either: upper-casing maps "ß" to "SS".
- **There is no truthiness mutator.** `x == null ? a : b` scoring 100% says nothing about
  `x ? b : a`, which differs for `0`, `''` and `NaN`. A guard separating *absent* from *zero*
  needs an explicit zero case. In JSX the same gap renders a stray `0`: `{count && <Badge />}`.

## Re-running one line, and hand-mutating a copy

Re-run a survivor's line alone before triaging it, under the same cap the sweep uses (its log
prints the full command):
`systemd-run --user --scope -p MemoryMax=10G -p MemorySwapMax=0 -- pnpm exec stryker run --mutate "src/utils/cart.ts:14-14" --reporters json,clear-text`. A scoped sweep can leave survivors
that a targeted re-run kills. `killedBy` in `mutation.json` says which test killed a mutant.
Check it for a mutant you wrote a test for, because a kill by an unrelated test can come from
state leaked between tests.

To settle a false survivor, make a copy of the repo with core's scratch-copy script, which
`core:mutation-test` and its triager name. It copies what git knows, not the installs and builds, and links the installed
packages into a `node_modules` of the copy's own, where Vitest keeps its cache. Apply the one mutation
there, run the test in the copied root with
`pnpm_config_verify_deps_before_run=false pnpm exec vitest run <file>`, and delete the copy. Without
that setting pnpm may first install, through the links into the project's own packages. Never install there, and never
hard-link `node_modules`, where a write to the copy's file is a write to the project's.

An error thrown during render is caught by the nearest error boundary, and one thrown in an event
handler only reaches the console, so assert the error state the user sees, or spy on `console.error`
and assert nothing arrived, or a green run proves nothing.
