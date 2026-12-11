# An Electron desktop stack with a Kotlin/Spring child-process backend

The workflow scaffolded web apps only: React served by nginx, Kotlin/Spring Boot behind it, all of it run in compose. The user's next apps are desktop apps (#245). They run on the user's own machine, keep their data locally, and have no web deployment. So a `desktop` stack now builds three roots:

- `frontend/`, the React SPA, built by the react pack unchanged;
- `backend/`, the Kotlin/Spring backend, built by the kotlin-spring pack on SQLite;
- `desktop/`, an Electron shell whose window renders the SPA and whose main process runs the backend.

This ADR records the walking skeleton (#247). The bundled JRE, the API's guards, MCP and embedded PostgreSQL follow in their own issues.

- **Electron, not Tauri.** #245 weighed them with the user:
  - Tauri's size and memory edge mostly disappears next to the JVM the backend needs.
  - Tauri renders through WebKitGTK on Linux, which risks slow canvas and WebGL charts.
  - Playwright drives Electron directly, renderer and main process alike ([Electron automated testing](https://www.electronjs.org/docs/latest/tutorial/automated-testing), [Playwright Electron](https://playwright.dev/docs/api/class-electron)); it can't drive Tauri's webview.
  - The shell stays TypeScript, with no Rust toolchain.
- **electron-vite builds the main process and the preload only.** The renderer is the SPA, already a Vite app with its own dev server and build, so the shell doesn't build it twice. electron-vite 6 runs on Vite 8 and Rolldown ([electron-vite](https://electron-vite.org/guide/)). A sandboxed preload can't be an ES module, so the preload is built as CommonJS ([Electron ESM](https://www.electronjs.org/docs/latest/tutorial/esm#preload-scripts)).
- **The desktop pack composes the others through the wizard's `uses`.** The wizard builds the react pack in `frontend/` and kotlin-spring in `backend/`, then writes the shell. The stack fixes the backend's database to SQLite, and passes each pack what it needs:
  - the SPA's Vite proxy points `/api` at `127.0.0.1:<port>`;
  - the backend binds `127.0.0.1` on that port, with its actuator under `/api/actuator`, through a `properties` answer kotlin-spring appends to `application.properties`.

  The port is a wizard question. Its default comes from a hash of the app's name into 47000–47999, so two apps seldom share one, and moves to the next free port when that one is taken.
- **The SPA calls a relative `/api`, wherever it runs.** In dev, Vite's proxy forwards it. In the built app, the shell serves the SPA's build from `app://app`, a scheme registered as standard and secure, so it behaves as an https origin with fetch ([`protocol.registerSchemesAsPrivileged`](https://www.electronjs.org/docs/latest/api/protocol#protocolregisterschemesasprivilegedcustomschemes), [`protocol.handle`](https://www.electronjs.org/docs/latest/api/protocol#protocolhandlescheme-handler)). The handler forwards `/api/*` to the backend on the loopback port, and guards every other path against leaving the build's folder. The SPA needs no CORS and no knowledge of the port, and #249 adds the UI's token in that one handler.
- **Attach in dev, spawn when built.** An environment variable, `DESKTOP_BACKEND`, chooses, documented in `desktop/README.md`:
  - `attach`, which `pnpm dev` sets: the shell waits for the backend `just up` runs under bootRun, with DevTools restarts, and loads Vite's dev URL. It never stops that backend.
  - `spawn`, the default and the only mode of a packaged app: the shell runs `java -jar` on the boot jar, from `JAVA_HOME` or the PATH. It passes `--server.port`, `--server.address=127.0.0.1` and `--app.data-dir=<userData>/data`, plus `--enable-native-access=ALL-UNNAMED` for sqlite-jdbc's native library, which JDK 24 on warns of otherwise ([JEP 472](https://openjdk.org/jeps/472)). The backend leads a process group of its own. The shell stops it on every quit path: SIGTERM to the group, then SIGKILL after 30 seconds, longer than the 20 seconds Spring's graceful shutdown phase may take, on `before-quit`, `will-quit`, process exit, SIGINT, SIGTERM and SIGHUP.

  Either way a splash window shows until the backend's health check answers UP, then the main window opens. A spawned backend has two minutes to get there. An attached one has no deadline, since `just up` may still be running a cold Gradle build, and the shell logs that it is waiting every ten seconds. A startup that fails after spawning stops the backend, and waits for it, before the app exits. A single-instance lock focuses the running window instead of starting a second backend. In spawn mode, a port something else holds stops the app with a message for now; #247's last PR handles it in the window.
- **The windows follow Electron's security checklist** ([Electron security](https://www.electronjs.org/docs/latest/tutorial/security)):
  - context isolation and the sandbox on, Node integration off, web security on, no webviews;
  - a Content Security Policy of `default-src 'self'; connect-src 'self'` on every response, relaxed in dev only for Vite's inline refresh preamble and its websocket;
  - navigation outside the app's origin blocked, `window.open` denied, every permission request and check denied, devtools in dev only;
  - a preload that exposes only `window.desktop` (`{ version }`) through `contextBridge`, which the SPA must treat as optional, since a browser has none.

  Where AppArmor restricts unprivileged user namespaces and Electron's `chrome-sandbox` isn't setuid root, as on Ubuntu 23.10 on, Chromium's sandbox can't start ([electron#42510](https://github.com/electron/electron/issues/42510)). The shell's scripts pass `--no-sandbox` only there, and never on CI. The generated CI job instead runs on `ubuntu-24.04` and lifts the restriction with `sysctl`, so the e2e run keeps the sandbox on.
- **The app is containerless, which amends ADR 0026.** A pack may declare `containerless`. A project whose every root is covered by one gets no compose file, Dockerfile or nginx config, and its justfile's `up` runs every root's dev recipe at once under just's `[parallel]` attribute (just 1.42), instead of starting compose. `reset` is still written only with compose. A pack's `dev` may add further `recipes`, which `up` leaves out: the shell's `desktop-built` builds every part and runs the app as it ships.
- **SQLite, in the app's data folder.** kotlin-spring's SQLite option (ADR 0030) keeps the file at `${app.data-dir}/app.db`, which the shell points at Electron's `userData`, and generates jOOQ with no container. The event-driven variant needs Kafka, which a desktop app can't run, so setup tells an architecture ADR choosing it that it is unsupported on desktop for now, through the shell pack's `unsupportedVariants`.
- **E2E runs the built app.** The shell's `test:e2e` builds the SPA, the boot jar and the shell, then drives the app with Playwright's `_electron.launch`, under `xvfb-run` on a Linux machine with no display ([Electron headless CI](https://www.electronjs.org/docs/latest/tutorial/testing-on-headless-ci)). One test proves the skeleton: the splash comes first, then the SPA renders from `app://`, its health call through `/api` answers UP, the SQLite file exists in a temporary data folder, and no Java process is left once the app quits. The Playwright config is `e2e.config.ts`, so the web-e2e pack never takes the shell for a browser app.

Deferred to their own issues:

- #248: a jlink-trimmed JRE and the AOT cache, bundled by electron-builder;
- #249: Host and Origin checks, the UI's per-launch token, and the API key;
- #250: MCP beside REST;
- #251: embedded PostgreSQL as a wizard option.

## Considered options

- **Tauri.** Smaller and lighter on its own, but not beside a JVM. WebKitGTK risks the charts on Linux, Playwright can't drive it, and it needs Rust.
- **The SPA calling `http://127.0.0.1:<port>` directly.** It needs CORS on the backend, the port baked into the build, and gives #249 no single place to add the token. `app://` keeps the SPA's calls relative, as in compose behind nginx.
- **`file://` for the built SPA.** Electron's checklist advises against it: every file shares one origin, and client-side routes and relative `/api` calls don't work.
- **A port chosen at each launch.** Scripts and AI clients (#245) need a port they can rely on, so the port is fixed per app, and configurable.
- **electron-vite building the renderer too.** That would duplicate the SPA's own Vite config, and a desktop app couldn't later serve the same SPA as a web app unchanged.
- **The shell starting the backend under bootRun in dev.** Gradle and DevTools then live and die with the window. `just up` already runs bootRun, so the shell attaches to it.
