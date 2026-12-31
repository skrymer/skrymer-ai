---
name: desktop-dev
description: The playbook for an Electron desktop app's shell in a project the desktop pack scaffolded (frontend/, backend/, desktop/). Use when changing ANYTHING in desktop/ (main process, preload, windows, app://, backend child process, logs, failure window, packaging, bundled JRE, AOT cache), when giving the SPA a native capability (file dialog, menu, notification, clipboard, tray), when wiring the renderer to the backend or to Electron. Sets the security rules (preload bridge, validated IPC, hardened windows, CSP), the /api rule, browser fallback, data folder, port, packaged runtime and dev loop, and routes the local API and MCP to `desktop:desktop-local-api`, the database and backup to `desktop:desktop-data`, e2e tests and their data to `desktop:desktop-e2e`, backend work to `kotlin-spring`'s backend skills and frontend work to `react:frontend-dev`.
---

# Desktop dev (Electron shell)

The playbook for any change under a `desktop` stack root, and for any React feature that needs the
desktop. A desktop app is three roots, each with its own playbook:

| Root | What it is | Playbook |
| --- | --- | --- |
| `frontend/` | The React SPA, unchanged from a web app's | `react:frontend-dev` |
| `backend/` | The Kotlin/Spring backend, on SQLite or an embedded PostgreSQL it runs itself, the shell's child process | `kotlin-spring:backend-dev`, `kotlin-spring:backend-testing`, `kotlin-spring:backend-migrations` |
| `desktop/` | The Electron shell: main process, preloads, windows | this skill |

Read the project's ADRs first: the scaffold's design is skrymer-ai ADR 0031, and `desktop/README.md`
lists the shell's settings. Build test-first (`core:tdd`) and hand off to `core:feature-sign-off`.

Three sibling skills hold the rest of the desktop rules, each whole: `desktop:desktop-local-api`,
the backend's local API (Host and Origin checks, tokens, the API key, MCP); `desktop:desktop-data`,
the database (SQLite or embedded PostgreSQL) and backup and restore; and `desktop:desktop-e2e`, an
e2e test's app, folders and seeded rows. Load each when its work comes up. The skill gate asks for
a sibling only before a write to a file that holds its concern: the shell's tokens, API key window
and pages, `backend.ts`, `backup.ts` and the PostgreSQL scripts, `e2e/`, and the backend's
`localapi/`, its `api/*Tools.kt` MCP tools, `database/`, `backup/` and `build.gradle.kts`. The
mixed shell files are gated on this skill alone, so load the sibling yourself before touching its
concern there: `index.ts`'s `/api` forwarding with the UI token, the API key window, the upgrade
watch, the backup dialogs, stopping the backend and the window for a database failure;
`protocol.ts`'s `forwardHeaders` and its refusal of the key's and backup's endpoints; `menu.ts`'s
Back up, Restore and API key items; `settings.ts`'s PostgreSQL folder; and a bridged channel in the
preloads.
The same goes for their code anywhere else, such as a cache listening for `DataRestored`.

## The security rules

The shell follows [Electron's security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
These are the rules a change most easily breaks. Setup's `--check` reports the first two as drift.
Lint holds what the code shows of them, and of the `/api` rules below, through two presets
`/core:setup` copies in and keeps at the release's: `desktop/eslint/shell-rules.mjs` and
`frontend/eslint/desktop-rules.mjs`. Fix the code its message names; never disable the rule, and
never write or edit a copy by hand.

- **Never weaken a window.** Every window gets `webPreferences(...)` from `src/main/security.ts`,
  in dev too, and not a flag of it is turned off "just to get it working". A feature that seems to
  need one goes through the preload instead.
- **Never loosen the CSP.** The built app's policy is `default-src 'self'; connect-src 'self'`.
  Its page also allows `style-src 'self' 'nonce-…'`: the shell names a fresh nonce in each page it
  serves, and `src/main.tsx` hands it to get-nonce, where Radix's dialogs, popovers and menus read
  it for the style elements they inject (skrymer-ai ADR 0053). Add no host, and no
  `'unsafe-inline'` or `'unsafe-eval'` to any directive. A style blocked only in the built app is
  the policy's gap, not one component's: read `verify.mjs app csp` on every screen you touched,
  and fix it at its source. A library that injects a `<style>` takes the nonce from get-nonce, or
  needs it by hand, as Radix's Select and ScrollArea viewports and sonner do
  ([injected-styles.md](references/injected-styles.md)). The app's own code sets custom properties
  through the `style` prop, never a `<style>` element: shadcn's chart's `ChartStyle` included,
  whose `--color-*` go on the chart container's `style`. Something the renderer can't load under
  the policy belongs in the backend, which the renderer reaches through `/api`.
- **The renderer reaches Electron only through the preload bridge.** The SPA never imports
  `electron` or a Node module, and never sees `ipcRenderer`. The preload exposes `window.desktop`
  with `contextBridge`: a small typed object of named functions, each wrapping **one fixed
  channel** and passing on data, never the raw event (checklist item 20).
- **Every IPC handler validates its sender.** An `ipcMain.handle` for the main window checks
  `fromApp(event, devUrl)` from `security.ts` before it does anything, so only the app's own origin
  (`app://app`, or the dev server in dev) is served (checklist item 17). It also validates the
  arguments, since the renderer is untrusted: types, lengths and allowed values, never a path or a
  command passed through.
- **Navigation, new windows and permissions stay blocked.** `guardContents` blocks navigation off
  the app's origin and denies `window.open`. The session denies every permission request. To open
  a link in the user's browser, add a bridge function whose handler checks the URL is `https:`,
  then calls `shell.openExternal`.

## Adding a native capability

A file or folder dialog, a menu, a notification or the clipboard is a main-process feature, which
the SPA reaches through the bridge. The worked example, a folder chooser, is in
[native-capability.md](references/native-capability.md). Each new capability has the same four parts:

1. **A handler in the main process,** on one channel named for what it does, such as
   `dialog:choose-export-folder`. It checks `fromApp` first, then does the work with Electron's
   API, the window from `BrowserWindow.fromWebContents(event.sender)`, and returns plain data.
   Register it once, when the app is ready, next to the other handlers in `src/main/`. Keep its
   logic in a small module of its own, unit-tested with fakes, as `failure.ts` and `lifecycle.ts`
   are.
2. **A function on `window.desktop`,** in the preload: `chooseExportFolder: () =>
   ipcRenderer.invoke("dialog:choose-export-folder")`, added to the `Desktop` type in
   `src/preload/desktop.ts`. A sandboxed preload can `require` only `electron`, and bundles the
   rest.
3. **A browser fallback in the SPA.** `window.desktop` is missing in a browser, where verify walks
   `frontend/`, and in the SPA's own tests, so the SPA declares it optional and every call checks for it.
   Without it the feature degrades: a text field instead of the dialog, a download instead of a
   saved file, or the control hidden. It never throws.
4. **Tests at each seam.** The handler's logic gets a Vitest test in `desktop/`, the SPA's
   fallback a component test in `frontend/`, and a flow worth proving end to end a Playwright test
   in `desktop/e2e/`, written to `desktop:desktop-e2e`'s rules.

## The renderer calls the backend at `/api`

The SPA calls the backend only by relative URLs under `/api/`, as in a web app. In dev, Vite's
proxy forwards them. In the built app, the `app://` handler forwards them to
`http://127.0.0.1:<port>`. So:

- never name a host or port in the SPA: the CSP blocks it, and the port isn't the SPA's to know;
- never add CORS to the backend (`@CrossOrigin`, `allowedOrigins`): the SPA's calls are same-origin;
- never call the backend from the main process on the renderer's behalf, unless the feature is
  the shell's own, such as the health check or the API key window;
- never handle a token or a key in the SPA: no `Authorization` header, no token in config or
  storage. The `app://` handler and Vite's proxy add the UI token to every `/api` call, and the
  renderer never sees it.

## Paths, the port and the data

- **The data folder comes from `app.data-dir`.** The shell passes `--app.data-dir=<userData>/data`
  to the backend, which keeps its database there (`app.db`, or the PostgreSQL cluster in
  `postgres/`). New files the backend writes go under
  `${app.data-dir}`, read through configuration. Never hard-code a path, a home folder or `./data`.
  The shell reads every place from `src/main/settings.ts`: `userData`, the logs folder and the
  overrides `desktop/README.md` lists.
- **The port lives in three places, which change together:** `desktop/src/main/port.ts`, the
  backend's `server.port`, and `frontend/vite.config.ts`'s `/api` proxy. Setup's `--check` reports
  any disagreement. The backend binds `127.0.0.1` only.
- **The backend knows nothing of Electron.** It is a plain Spring Boot app, run by `bootRun` in dev
  and `java -jar` by the shell. A desktop feature never adds an Electron concept to it.

## The packaged app

`pnpm package` jlinks a Java 25 runtime into the app's `resources/runtime`, extracts the backend's
jar into `resources/backend`, and trains the JVM AOT cache, `resources/backend/app.aot`, on that
runtime (skrymer-ai ADR 0032, `desktop/README.md`).

- **A packaged app never uses the user's Java.** It runs `resources/runtime/bin/java` and ignores
  `JAVA_HOME` and the PATH, never falling back to them, not even when the bundled runtime is
  missing. The AOT cache loads only on the JDK build it was trained with, the runtime holds only
  the modules the backend needs, and the user's Java may be any version, or none. A missing runtime
  or jar is a broken install, and its failure says to reinstall. Decline a fallback to the
  machine's Java, say why, and keep that failure clear instead.
- **A module needed only by reflection goes in the floor.** The runtime has the modules jdeps finds
  plus `FLOOR` in `desktop/scripts/runtime.ts`. A library that reaches a JDK module by reflection or
  a service loader works under `just up`, on the full JDK, and fails only packaged, with a
  `ClassNotFoundException`, `NoClassDefFoundError` or `UnsupportedCharsetException` naming
  something of a `java.*` or `jdk.*` module. Add that module to `FLOOR`, with a comment naming the
  library and why, then repackage with `pnpm test:e2e`. Never pass `--add-modules` to the backend's
  `java`, which can't add a module the runtime lacks.
- **The JVM's options live in `javaArgs`.** The cache holds only while the app runs with the
  options it was trained with, and the training run (`scripts/aot.ts`) builds them from the
  shell's `javaArgs` too. Add a JVM option there, never in a second place.
- **The runtime stays on JDK 25.** JDK 26's jlinked runtime can't load its own AOT cache, so
  `scripts/bundle.ts` refuses any other JDK.

## Failures and logs

A splash shows until the backend is healthy. If the backend can't start or stops later, the
failure window shows the reason, the backend's last log lines and the log's path, with Restart and
Quit. There's no auto-restart. Report a new startup problem through it, by throwing a
`StartupFailure` with a reason and a hint, never through a native dialog. The backend's output goes to `backend.log`, and the shell's events to
`desktop.log`. Both are in Electron's logs folder, or `DESKTOP_LOG_DIR`, and each is rotated at 5 MB.

The user closing the splash, the main window or the failure window quits the app, whatever other
window is open. `Windows` in `src/main/windows.ts` holds that rule, so a window you add beside them
needs no quitting of its own.

## The dev loop

- `just up` runs the SPA's Vite server, the backend under `bootRun` (DevTools restarts), and the
  shell in **attach** mode: the shell waits for that backend and never stops it.
- `just desktop-built` builds and packages every part and runs the packaged app, in **spawn**
  mode: the shell starts the backend on the bundled runtime and stops it on quit. Use it to try
  anything about the child process, the failure window or the logs.
- In `desktop/`, `pnpm test` runs the unit tests, and `pnpm test:e2e` packages the app and drives
  it with Playwright's `_electron`. On Linux with xvfb installed it runs on a virtual display, off
  your screen and clipboard; `DESKTOP_E2E_HEADED=1` runs it on your screen, as `--debug` and `--ui`
  need. The app ships for Linux only: off it, both run the unpackaged built app on the machine's JDK,
  and say so.
- **The installers' tests are CI's**: it runs the end-to-end tests against the AppImage and the installed deb. Run them so
  yourself only when the change touches packaging, then once, after the last fix.
- A backend change follows `kotlin-spring:backend-dev` (its tests `kotlin-spring:backend-testing`, its migrations `kotlin-spring:backend-migrations`), and an SPA change `react:frontend-dev`. A
  feature that spans both is still two changes, each test-first in its own root.
