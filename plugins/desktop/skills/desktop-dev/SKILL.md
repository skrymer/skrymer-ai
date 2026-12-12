---
name: desktop-dev
description: The playbook for an Electron desktop app's shell, in a project the desktop pack scaffolded (frontend/, backend/ and desktop/). Use when changing ANYTHING in desktop/ (the main process, the preload, a window, the app:// protocol, the backend's child process, its logs or failure window, the packaging with its bundled Java runtime and AOT cache), when giving the React app a native capability (a file or folder dialog, a menu, a notification, the clipboard, a tray), when wiring the renderer to the backend or to Electron, or when letting a script or another program call the desktop app's API, or when backing up, restoring, exporting or importing the app's data. Sets the security rules (the preload bridge, validated IPC, the hardened windows and CSP), the /api rule, the local API's guards (Host and Origin checks, the UI and shell tokens, the API key, testing endpoints behind them), the browser fallback, the data folder and the port, backup and restore, the packaged app's runtime, and the dev loop, and routes backend work to `kotlin-spring:backend-dev` and frontend work to `react:frontend-dev`.
---

# Desktop dev (Electron shell)

The playbook for any change under a `desktop` stack root, and for any React feature that needs the
desktop. A desktop app is three roots, each with its own playbook:

| Root | What it is | Playbook |
| --- | --- | --- |
| `frontend/` | The React SPA, unchanged from a web app's | `react:frontend-dev` |
| `backend/` | The Kotlin/Spring backend, on SQLite, the shell's child process | `kotlin-spring:backend-dev` |
| `desktop/` | The Electron shell: main process, preloads, windows | this skill |

Read the project's ADRs first: the scaffold's design is skrymer-ai ADR 0031, and `desktop/README.md`
lists the shell's settings. Build test-first (`core:tdd`) and hand off to `feature-sign-off`.

## The security rules

The shell follows [Electron's security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
These are the rules a change most easily breaks. Setup's `--check` reports the first two as drift.

- **Never weaken a window.** Every window gets `webPreferences(...)` from `src/main/security.ts`:
  `contextIsolation` and `sandbox` on, `nodeIntegration` off, `webSecurity` on, no webviews. Never
  set `nodeIntegration: true`, `contextIsolation: false`, `sandbox: false` or `webSecurity: false`,
  not in dev, and not "just to get it working". A feature that seems to need one goes through the
  preload instead.
- **Never loosen the CSP.** The built app's policy is `default-src 'self'; connect-src 'self'`. Add
  no host, no `'unsafe-inline'` script and no `'unsafe-eval'`. Something the renderer can't load
  under it belongs in the backend, which the renderer reaches through `/api`.
- **The renderer reaches Electron only through the preload bridge.** The SPA never imports
  `electron` or a Node module, and never sees `ipcRenderer`. The preload exposes `window.desktop`
  with `contextBridge`: a small typed object of named functions, each wrapping **one fixed
  channel**, and never `ipcRenderer` itself, a generic `send(channel, ...)` or a callback that
  receives the raw event (checklist item 20).
- **Every IPC handler validates its sender.** An `ipcMain.handle` for the main window checks
  `fromApp(event, devUrl)` from `security.ts` before it does anything, so only the app's own origin
  (`app://app`, or the dev server in dev) is served (checklist item 17). It also validates the
  arguments, since the renderer is untrusted: types, lengths and allowed values, never a path or a
  command passed through.
- **Navigation, new windows and permissions stay blocked.** `guardContents` blocks navigation off
  the app's origin and denies `window.open`. The session denies every permission request. To open
  a link in the user's browser, add a bridge function whose handler validates the URL as
  `https:`, then calls `shell.openExternal`.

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
   in `desktop/e2e/`.

## The renderer calls the backend at `/api`

The SPA calls the backend only by relative URLs under `/api/`, as in a web app. In dev, Vite's
proxy forwards them. In the built app, the `app://` handler forwards them to
`http://127.0.0.1:<port>`. So:

- never `fetch("http://127.0.0.1:47123/api/...")` or `http://localhost:<port>` in the SPA. The
  CSP blocks it, and the port isn't the SPA's to know;
- never add CORS to the backend (`@CrossOrigin`, `allowedOrigins`): the SPA's calls are same-origin;
- never call the backend from the main process on the renderer's behalf, unless the feature is
  the shell's own, such as the health check or the API key window;
- never handle a token or a key in the SPA: no `Authorization` header, no token in config or
  storage. The `app://` handler and Vite's proxy add the UI token to every `/api` call, and the
  renderer never sees it.

## The local API's guards

The backend checks every request itself (skrymer-ai ADR 0034, `backend/.../localapi/`,
`desktop/README.md`): the Host must be `127.0.0.1:<port>` or `localhost:<port>` (else `421`), an
Origin, when sent, must be the app's (else `403`), and every `/api` path, health included, needs a
bearer credential, the shell's per-launch **UI token**, the shell's own token or the user's **API
key** (else `401`).

- **A new endpoint is protected automatically.** Add a controller and nothing else: Spring
  Security's `anyRequest().authenticated()` already guards it. Never `permitAll` a path, not for a
  script, a health probe or a webhook, and never `@CrossOrigin` or a `CorsConfigurationSource`.
- **Tests go through `localCaller()`.** An endpoint's MockMvc test sends each request
  `.with(localCaller())`, from `src/test/.../localapi/LocalCaller.kt`: the loopback Host and the
  tests' UI token (`localCaller(key)` for a script's call, `localCaller(null)` for none). A test
  answered `421` or `401` is missing it. Never fix such a test by loosening the guards: no
  `permitAll`, no test profile that turns them off, no `@WithMockUser`, no mocked-away filter, no
  extra host.
- **External callers use the API key.** A script, a CLI or another program on the machine sends
  `Authorization: Bearer <key>`, the key the user generates once in **Settings ▸ API key…**. So "an
  endpoint a script can call" is an ordinary endpoint, plus the README's `curl` example. There's no
  key until the user makes one, so external access stays off by default; never generate one at
  startup, or store or log it in plain text.
- **Never weaken the Host and Origin checks** in `LocalRequestFilter`, nor add a host, an origin or
  a bypass to them. They are what stops a web page reaching the API through DNS rebinding or a
  cross-site request. A client that is refused needs the key, not another host.
- **The tokens go in the environment.** The shell generates two for each spawned backend, the UI
  token it adds to the renderer's calls and its own, and passes them as `APP_LOCALAPI_UITOKEN` and
  `APP_LOCALAPI_SHELLTOKEN`, which outrank every properties file; it passes on no `SPRING_*`
  variable. Never put a token, or any secret, in `javaArgs`, where `ps` shows it, or in a
  properties file. In dev the tokens are the fixed `dev-ui-token-not-a-secret` and
  `dev-shell-token-not-a-secret`, in the dev profile alone, which the jar leaves out.
- **The API key's endpoints are the shell's.** `/api/auth/**` takes the shell's own token alone:
  the UI token, which the `app://` handler and Vite's proxy add, is refused there, and the handler
  doesn't forward them either. Only the API key window, through the main process, reaches them.
  Never add the shell's token to Vite's proxy or a forwarded call.
- **The key never enters the SPA.** It is shown in the shell's own window alone, which an XSS in
  the SPA can't read. To manage it from the app's UI, the SPA's button asks the main process, over
  a bridged channel with its sender validated, to open that window (`openApiKey()`); never bridge a
  channel that generates the key or returns it, or its status, to the renderer.

## Paths, the port and the data

- **The data folder comes from `app.data-dir`.** The shell passes `--app.data-dir=<userData>/data`
  to the backend, which keeps its SQLite file there. New files the backend writes go under
  `${app.data-dir}`, read through configuration. Never hard-code a path, a home folder or `./data`.
  The shell reads every place from `src/main/settings.ts`: `userData`, the logs folder and the
  overrides `desktop/README.md` lists.
- **The port lives in three places, which change together:** `desktop/src/main/port.ts`, the
  backend's `server.port`, and `frontend/vite.config.ts`'s `/api` proxy. Setup's `--check` reports
  any disagreement. The backend binds `127.0.0.1` only.
- **The backend knows nothing of Electron.** It is a plain Spring Boot app, run by `bootRun` in dev
  and `java -jar` by the shell. A desktop feature never adds an Electron concept to it.

## Backup and restore

**File ▸ Back up…** and **File ▸ Restore…** (skrymer-ai ADR 0035, `desktop/src/main/backup.ts`,
`backend/.../backup/`) save and replace the whole SQLite file while the app runs, through SQLite's
online backup API, behind `GET` and `PUT /api/backup`; the shell asks `GET /api/backup/limits`
before it uploads, and a restore checks, migrates and refuses an upload before the data changes.

- **New data is backed up with no code.** A backup copies every page of the database, so a new
  table, column or migration is in it automatically. Never add a table to a backup list, write a
  per-table export for it, or put data the user would lose outside the database (a file beside it
  isn't in the backup). An older backup is migrated on restore, so a new migration needs nothing
  either.
- **Never copy the database file while the app runs**, nor read it with `Files.copy`, `cp` or a
  second writer: the copy can catch it mid-write and misses what the write-ahead log holds. Back up
  through `Backups.backUpTo`, or quit the app first.
- **Backup and restore are the shell's.** `/api/backup/**` takes the shell's own token alone: the
  UI token and the API key are refused (for now: a restore replaces all the data), and the `app://`
  handler doesn't forward the path. To start one from the SPA, bridge a channel, its sender
  validated, that asks the main process to run the menu's flow; never send the backup's bytes or a
  file path to the renderer, or a path over HTTP.
- **What the backend holds in memory listens for `DataRestored`.** A restore replaces every row
  under the running app; a cache of the database's data (like `ApiKeys`' hash) clears itself with
  `@EventListener(DataRestored::class)`, else it serves the data from before. The data is replaced
  by the time the event goes out, so a listener that fails is logged and the restore still succeeds:
  a listener must not count on failing to undo it.
- **A restore runs no trigger it didn't ship with.** An upload is opened with `trusted_schema` off
  and refused when, migrated, it has a trigger or view this app's database lacks, so a new trigger
  or view goes in a migration, never into data a user restores.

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
`StartupFailure` with a reason and a hint, never through a native dialog, which Playwright can't
see under xvfb. The backend's output goes to `backend.log`, and the shell's events to
`desktop.log`. Both are in Electron's logs folder, or `DESKTOP_LOG_DIR`, and each is rotated at 5 MB.

## The dev loop

- `just up` runs the SPA's Vite server, the backend under `bootRun` (DevTools restarts), and the
  shell in **attach** mode: the shell waits for that backend and never stops it.
- `just desktop-built` builds and packages every part and runs the packaged app, in **spawn**
  mode: the shell starts the backend on the bundled runtime and stops it on quit. Use it to try
  anything about the child process, the failure window or the logs.
- In `desktop/`, `pnpm test` runs the unit tests, and `pnpm test:e2e` packages the app and drives
  it with Playwright's `_electron`, under `xvfb-run` on a Linux machine with no display. The app
  ships for Linux only: off it, both run the unpackaged built app on the machine's JDK, and say so.
- A backend change follows `kotlin-spring:backend-dev`, and an SPA change `react:frontend-dev`. A
  feature that spans both is still two changes, each test-first in its own root.
