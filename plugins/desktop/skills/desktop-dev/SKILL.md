---
name: desktop-dev
description: The playbook for an Electron desktop app's shell in a project the desktop pack scaffolded (frontend/, backend/, desktop/). Use when changing ANYTHING in desktop/ (main process, preload, windows, app://, backend child process, logs, failure window, packaging, bundled JRE, AOT cache), when giving the SPA a native capability (file dialog, menu, notification, clipboard, tray), when wiring the renderer to the backend or to Electron, when letting a script or an AI agent (MCP, Claude Code) call the app, when backing up, restoring, exporting or importing its data, or when an e2e test of the app needs data. Sets the security rules (preload bridge, validated IPC, hardened windows, CSP), the /api rule, the local API's guards (Host, Origin, tokens, API key, tests behind them), MCP beside REST, e2e fixtures and seeding, browser fallback, data folder, SQLite or embedded PostgreSQL, port, backup, packaged runtime and dev loop; routes backend work to `kotlin-spring`'s backend skills, frontend work to `react:frontend-dev`.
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
lists the shell's settings. Build test-first (`core:tdd`) and hand off to `feature-sign-off`.

## The security rules

The shell follows [Electron's security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
These are the rules a change most easily breaks. Setup's `--check` reports the first two as drift.

- **Never weaken a window.** Every window gets `webPreferences(...)` from `src/main/security.ts`:
  `contextIsolation` and `sandbox` on, `nodeIntegration` off, `webSecurity` on, no webviews. Never
  set `nodeIntegration: true`, `contextIsolation: false`, `sandbox: false` or `webSecurity: false`,
  not in dev, and not "just to get it working". A feature that seems to need one goes through the
  preload instead.
- **Never loosen the CSP.** The built app's policy is `default-src 'self'; connect-src 'self'`.
  Its page also allows `style-src 'self' 'nonce-…'`: the shell names a fresh nonce in each page it
  serves, and `src/main.tsx` hands it to get-nonce, where Radix reads it for the style elements it
  injects (skrymer-ai ADR 0053). Add no host, and no `'unsafe-inline'` or `'unsafe-eval'` to any
  directive. A style blocked only in the built app is the policy's gap, not one component's: read
  `verify.mjs app csp` on every screen you touched, and fix it at its source. A library that
  injects a `<style>` takes the nonce from get-nonce. The app's own code sets custom properties
  through the `style` prop, which the policy allows, never through a `<style>` element: shadcn's
  chart's `ChartStyle` included, whose `--color-*` go on the chart container's `style`. Something the
  renderer can't load under the policy belongs in the backend, which the renderer reaches through `/api`.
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
   - **An e2e test takes its app and data from the fixtures** in `desktop/e2e/support/app.ts`
     (skrymer-ai ADR 0045). Import `test` and `expect` from there, never from `@playwright/test`.
     `dirs` is a fresh data folder, log folder and Electron user data of the test's own, removed
     after it, failed or passed. `app` is the app launched on them through `launchSpec`. Use
     `launch` instead to start it yourself: after setting up its folder, with more environment,
     again, or on a second `dirsIn(...)` inside `dirs.root`. Write no `mkdtemp`,
     `DESKTOP_DATA_DIR` or `try`/`finally` of your own.
   - **Rows come from `seed`,** which posts to the app's own `/api` from the main window, as the
     SPA does: `await seed("/api/notes", newNote({ title: "Groceries" }))`, which answers the
     response's JSON and fails the test on any status but 2xx. It reaches the newest app still
     running: ask for `app` beside it, or `launch` first. Seed one row at a time, each awaited,
     so rows land in a known order. The `app://` handler adds the UI token, so the test holds no credential and
     passes the guards a click does. Build each body with a factory named for the domain, whose
     return type is the frontend's generated client type, so a contract change breaks the seed
     at compile time. Give each test's rows values of its own, and assert on those rows, never
     on a count of everything.
   - **Never seed another way.** These paths are rejected:
     - a test-only IPC channel or `app.evaluate` call into the main process, which ships in the
       packaged app as surface against the narrow-IPC rule;
     - the API key, which doesn't exist until a user generates one in Settings ▸ API key…;
     - a prepared data file (an SQLite file or a cluster) copied into the data folder, which
       skips the migrations and ages with every schema change.

     A data file is right only when the file is the test's subject: an upgrade, a backup or a
     restore. A precondition the API can't reach is tested in the backend instead.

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

## MCP for AI agents

The wizard asks whether the backend serves MCP, yes by default (skrymer-ai ADR 0036). When it does,
it serves MCP at `/mcp` over streamable HTTP, beside REST, through Spring AI's MCP server
(`desktop/README.md`), and the example `greeting/` has one service under both
`api/GreetingController` and `api/GreetingTools`.

- **Check that the app serves MCP before adding a tool.** It does when `backend/build.gradle.kts`
  has `spring-ai-starter-mcp-server-webmvc` and `localapi/McpTransport.kt` exists. Without them the
  app was created without MCP: say so, and that adding it back means re-adding every piece ADR 0036
  lists, which this playbook doesn't cover; never add a tool, a starter or an `/mcp` rule on its own.
- **A tool is an inbound adapter beside the REST controllers.** An `@McpTool` method on a
  `@Component` in the domain's `api` package (`web` in the layered architecture), calling the same
  service the controller calls, and returning its result. Never put the logic in the tool, reach a
  repository or jOOQ from it, or duplicate a REST endpoint's rules there: an agent and the UI get
  the same answer. Give it a description the agent can choose it by, and `readOnlyHint = true` when
  it changes nothing.
- **MCP stays behind the API key.** `LocalApiSecurity` builds its rule from Spring AI's endpoint
  property (`McpServerStreamableHttpProperties.mcpEndpoint`), so the endpoint takes the API key
  alone wherever it is set, behind the same Host and Origin checks: the UI's and the shell's tokens
  are refused, and the `app://` handler forwards nothing outside `/api`. Never `permitAll` it, move
  it under `/api`, open it to a token, hard-code its path in the rule, or turn on Spring AI's own
  security in its place. An agent is set up with the README's `claude mcp add --transport http ...
  --header "Authorization: Bearer <key>"`, a key from Settings ▸ API key…; give it with the app's
  own port, read from `desktop/src/main/port.ts`, never a placeholder or a test's port. After the
  key is regenerated, `claude mcp remove` it and add it again.
- **Keep `McpTransport`.** It closes the agents' sessions, streams and all, when the key is
  regenerated (`ApiKeyRegenerated`), and as the app stops, before the web server's graceful shutdown
  waits on them; without it an agent's open stream holds the quit for the whole shutdown phase.
- **Never stdio.** A stdio server is a second backend the agent starts, opening the same data as
  the running app's. Never add `spring.ai.mcp.server.stdio`, a second entry point or a
  launcher script; the agent connects to the running app over HTTP.
- **Test a tool through a real MCP client.** `localMcpClient(port, key)`, from
  `src/test/.../localapi/LocalMcpClient.kt`, connects over the backend's socket in a
  `@SpringBootTest(webEnvironment = RANDOM_PORT)` test with a key from `ApiKeys.generate()`, as
  `GreetingToolsTest` does: list the tools, call the new one, and compare its answer with the REST
  endpoint's for the same input. Unit-test the service, not the tool.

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

## The database: SQLite or embedded PostgreSQL

The wizard asked which. Tell them apart before touching data, the backend or packaging:
`backend/build.gradle.kts` has a `postgresqlBinaries` task (theseus-rs's binaries) on embedded
PostgreSQL, and `org.xerial:sqlite-jdbc` on SQLite; `desktop/README.md` has a "The database"
section on PostgreSQL and "Backing up and restoring" on SQLite. Never assume SQLite.

On embedded PostgreSQL (skrymer-ai ADR 0037), the backend starts PostgreSQL 18 itself as it
starts, from the binaries the app ships in `resources/postgres` (`backend/build/postgresql` in
dev, `DESKTOP_POSTGRES_DIR` to override), on `${app.data-dir}/postgres`, listening on 127.0.0.1
alone on a free port with a generated password, and stops it after its data source has closed.

- **Never `pg_ctl`**, `pg_ctlcluster`, `systemctl` or a server of the machine's. `pg_ctl` starts
  a server in a session of its own that outlives the app. The backend's `database/EmbeddedPostgres.kt`
  runs `postgres` as its own child; change it there, keeping it a direct child.
- **Never Testcontainers, Docker or an H2 for the backend's tests.** They run on the binaries the
  app ships: the Gradle test task downloads them once and names them in `APP_POSTGRES_BINARIES`,
  and every Spring context gets a cluster under `build/test-data`. jOOQ's code generation runs on
  the same binaries. A test needs nothing more than `@SpringBootTest`, as on SQLite.
- **The shell stops the backend with `SIGTERM` to Java alone**, so the server stops in Spring's
  order, then sweeps what is left of its process group once Java exits. Keep both: signalling the
  whole group first stops PostgreSQL before the pool closes, and dropping the sweep leaves a
  crashed backend's server running.
- **An update that brings a new major upgrades the user's data itself** (ADR 0038,
  `database/ClusterUpgrade.kt`): on the first start, the old major's server, from the copy an
  earlier version kept in `postgres/runtime/<major>`, runs the old cluster while the new `pg_dump`
  dumps it; `pg_restore` restores it into a new cluster in one transaction, checked against the old,
  swapped in by renames, the old one kept as `data.pg<major>-<time>` until a later start is fully
  up (ApplicationReadyEvent). Crash-safe and restartable; it carries the database's and its user's
  settings; a hung tool is stopped by a no-progress watchdog. The splash says "Upgrading your data
  to PostgreSQL N…" from the backend's `skrymer-ai: upgrading-postgres to=N` heartbeat lines
  (`UpgradeWatch`), and the health wait doesn't time out while they keep coming. Never add
  `pg_upgrade`, a migration of your own or a special case per version beside it.
- **To bump the major, change the pins alone**: the new release's URL and SHA-256 in
  `postgresqlBinaries` (`build.gradle.kts`), and the old pin moved to `previousPostgresqlBinaries`,
  which the upgrade's tests (`ClusterUpgradeTest`) and the e2e test start from, so they prove the
  upgrade from what users run now. The upgrade path carries every user, however many versions they
  skipped, from 18 on.
- **Never touch `data`, `runtime`, `upgrade`, `lock` or `cluster.properties` under `postgres/` by hand or
  in code**, nor stop making the `runtime/<major>` copy to save its 71 MB: an update replaces
  `resources/postgres`, and that copy is all the next major has to read the user's data with. The
  backend deletes old runtimes and kept clusters itself, once nothing needs them.
- **Its failures have exit codes the shell explains** (`databaseFailure` in `backend.ts`): 69, the
  server couldn't start; 70, the upgrade failed, the data untouched, with `postgres/upgrade.log`'s
  path; 73, another running backend holds the data's `postgres/lock`; 75, too little disk space for
  the upgrade (about 3× the data plus the 71 MB runtime copy) or for the runtime copy; 78, data a newer major made,
  or an older one with no runtime kept. The shell refuses a glibc older than 2.36 before it starts,
  which the binaries need.
- **Never copy the cluster folder while the app runs**: back up from the menu (below).

## Backup and restore

**File ▸ Back up…** and **File ▸ Restore…** (`desktop/src/main/backup.ts`, `backend/.../backup/`)
save and replace all the app's data while it runs, behind `GET` and `PUT /api/backup`, on either
database: on SQLite, the database file through SQLite's online backup API (skrymer-ai ADR 0035); on
the embedded PostgreSQL, a `pg_dump` custom-format archive, `.dump`, restored by `pg_restore` into
a staging database as a role that is no superuser, checked, migrated, then swapped in by renames
(ADR 0039). The shell holds nothing of the database: it asks `GET /api/backup/limits` for the
backup's extension, its size limit and where the data a restore replaces is kept, and shows the
backend's words. A restore checks, migrates and refuses an upload before the data changes.

- **New data is backed up with no code.** A backup holds the whole database, so a new table,
  column or migration is in it automatically. Never add a table to a backup list, write a
  per-table export for it, or put data the user would lose outside the database (a file beside it
  isn't in the backup). An older backup is migrated on restore, so a new migration needs nothing
  either.
- **Never back up by hand while the app runs.** On SQLite, never copy the database file or read it
  with `Files.copy`, `cp` or a second writer: the copy can catch it mid-write and misses what the
  write-ahead log holds; back up through `Backups.backUpTo`, or quit the app first. On PostgreSQL,
  never run `pg_dump`, `pg_restore` or `psql` by hand, nor copy `postgres/`: the backend runs the
  bundled tools with the cluster's password file, under its watchdog, and a restore by hand skips
  the checks, the staging and the swap.
- **A backup in code goes through `Backups`.** A scheduled backup, a support endpoint or a backup
  before a risky change injects `Backups` (`backend/src/main/kotlin/<package>/backup/Backups.kt`)
  and calls `backUpTo(file)`, which makes the same archive the menu does, on either database. Never
  launch `pg_dump` from Kotlin (`ProcessBuilder`, `Runtime.exec`), look up the binaries, or read
  the database's password for it; say so if asked to.
- **Where the safety copies are.** Each restore keeps the data it replaced, the newest three. On
  SQLite they are files, `backups/before-restore-<time>.db` beside the database, which the menu can
  restore. On PostgreSQL they are databases, `before_restore_<time>`, inside the app's cluster: to
  go back to one, it has to be the live database, so they aren't restorable from the menu, they
  count toward the disk an upgrade needs, and a new major's upgrade dumps the live database alone,
  so they don't survive it. The restore's message names the copy.
- **Never change the swap's pieces.** On PostgreSQL, `postgres/restore-swap` is the swap's crash
  marker, finished on the next start; `app_restore_*` databases and roles are a restore's staging,
  dropped on the next start; `spring.datasource.hikari.allow-pool-suspension` holds requests during
  the swap. Don't remove any of them, or touch them by hand.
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
- **A restore runs no code it didn't ship with.** On SQLite an upload is opened with
  `trusted_schema` off and refused when, migrated, it has a trigger or view this app's database
  lacks. On PostgreSQL it is refused when, migrated, its schema isn't the live database's to the
  letter, as `pg_dump --schema-only` writes it. So every table, function, trigger, view or default
  goes in a migration, never made at runtime or into data a user restores.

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
- A backend change follows `kotlin-spring:backend-dev` (its tests `kotlin-spring:backend-testing`, its migrations `kotlin-spring:backend-migrations`), and an SPA change `react:frontend-dev`. A
  feature that spans both is still two changes, each test-first in its own root.
