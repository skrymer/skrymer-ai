# The desktop shell

Electron around the React SPA in `../frontend`, with the Spring Boot backend in `../backend` as its child process (skrymer-ai ADR 0031).

## Running it

- `just up` runs the SPA's Vite dev server, the backend under bootRun, and this shell attached to both.
- `just desktop-built` builds and packages every part, then runs the packaged app as it ships: the shell spawns the backend on the bundled runtime and stops it on quit.
- `pnpm test` runs the unit tests; `pnpm test:e2e` packages the app and drives it with Playwright. On Linux with xvfb installed (`sudo apt install xvfb`) the tests run on a virtual display, so no window opens on your screen and your clipboard stays as it is; `DESKTOP_E2E_HEADED=1 pnpm test:e2e` runs them on your screen, as Playwright's `--debug` and `--ui` need. Without xvfb they run on your screen, and where there is no display either, the run stops. Each test runs the app on a data folder, log folder and Electron user data of its own, which the fixtures in `e2e/support/app.ts` make and remove after it, failed or passed, and creates the data it needs through the app's own `/api` from the main window, with their `seed`. `e2e/app.spec.ts` tests what every app keeps, whatever its screens and endpoints: the shell, the backend it runs, the API key, backup and restore. `e2e/greeting.spec.ts` is the starter example's own test, of its screen and the greeting behind it, and goes when the example is replaced, the new feature's tests in its place.
- `DESKTOP_E2E_EXECUTABLE=<executable> pnpm test:e2e` drives another packaged app, such as an installed one, as it is: nothing is built, a link to the executable is followed to find its resources, and no test changes the app's files, so a read-only install works. The crash test runs on a copy of the backend in its own temporary folder.
- `pnpm package` packages the app into `dist/linux-unpacked`, then builds the AppImage and the deb from it in `dist/` (see below). `--dir` stops at the packed app; `--prepackaged` builds the installers alone, from the app `pnpm test:e2e` packed.
- `pnpm smoke` drives the end-to-end tests against the AppImage, extracted, and the deb: installed on CI, where sudo asks no password, else extracted. Its arguments go to Playwright, such as `--grep`.
- After `pnpm package --dir`, `pnpm startup` times the backend's start with the AOT cache, demanded with `-XX:AOTMode=on` so a rejected cache fails, and without.
- The app is packaged for Linux only. Elsewhere, such as on a developer's Mac, `just desktop-built` and `pnpm test:e2e` run the unpackaged built app, spawning the backend's jar on the JDK in `JAVA_HOME` or on the PATH, and say so; the tests of the bundled runtime are skipped there, and `pnpm startup` refuses.

## The packaged app

The packaged app needs no Java on the machine (skrymer-ai ADR 0032). `pnpm package` builds the SPA, the boot jar and the shell, then `scripts/bundle.ts` stages `bundle/`, and electron-builder (`electron-builder.yml`) copies it into the app's resources:

| In `resources/` | What it is                                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime/`      | A Java 25 runtime, jlinked from Temurin to the modules jdeps finds the backend needs, plus a floor of modules it misses (`FLOOR` in `scripts/runtime.ts`). |
| `backend/`      | The boot jar extracted: `app.jar`, its libraries in `lib/`, and `app.aot`, the JVM AOT cache.                                                              |
| `frontend/`     | The built SPA, which app:// serves.                                                                                                                        |
<!-- <postgres> -->
| `postgres/`     | The PostgreSQL the backend runs its database from: the server, `initdb`, `pg_dump` and `pg_restore`, their libraries, and their licences (see below).      |
<!-- </postgres> -->

electron-builder's `afterPack` hook, `scripts/after-pack.ts`, trains `app.aot` inside the packed app, on the bundled runtime, then starts the app on it with `-XX:AOTMode=on`, failing the build if the cache can't be used. The packaged shell runs `resources/runtime/bin/java -XX:AOTCache=resources/backend/app.aot -jar resources/backend/app.jar`, never `JAVA_HOME` or the PATH, and starts without the cache, only slower, if it is missing. A missing runtime or jar shows the failure window, saying to reinstall; a runtime that is there but can't be run says to reinstall or check it is executable, and a missing jar `DESKTOP_BACKEND_JAR` named names the variable.

The runtime is linked from JDK 25 only: JDK 26's jlinked runtime can't load its own AOT cache. A library that needs a JDK module only by reflection fails at runtime with a `ClassNotFoundException` or `NoClassDefFoundError` for a `java.*` or `jdk.*` class; add that module to `FLOOR`, saying why. The floor already holds the modules found only through a service, which jdeps never names: `jdk.localedata`, for dates and numbers in the user's language, and `jdk.charsets`.

## The installers

`pnpm package` builds two, named for the version in `package.json`:

- **The AppImage**, `dist/<productName>-<version>.AppImage`, runs on any Linux once it is executable: `chmod +x shop-0.1.0.AppImage && ./shop-0.1.0.AppImage`. Its runtime is the static one (`toolsets` in `electron-builder.yml`), so libfuse2 isn't needed, only FUSE itself. Where AppArmor restricts unprivileged user namespaces (Ubuntu 24.04), the AppImage's launcher finds Chromium's sandbox can't start and runs the app with `--no-sandbox`: it runs, unsandboxed. Install the deb to keep the sandbox there.
- **The deb**, `dist/<name>_<version>_amd64.deb`, for Debian and Ubuntu: `sudo apt install ./shop-desktop_0.1.0_amd64.deb`. It installs the app in `/opt/<productName>/`, links it onto the PATH, and, where AppArmor is there, an AppArmor profile that lets its sandbox start. `sudo apt remove shop-desktop` uninstalls it. Its description, author and homepage come from `package.json`: set the author's email if the wizard left `set-your-email@example.com`.

The AOT cache is trained in `dist/linux-unpacked` and holds the jars' modification times, which the JVM checks before using it. The installers are built from that folder, the AppImage's files hard-linked into its stage so they keep their times (`scripts/installers.ts`); `pnpm smoke` proves each still starts with the cache.

## Cutting a release

The `skrymer-ai release` workflow (`.github/workflows/skrymer-ai.release.yml`, which setup writes) builds both installers on a `v` tag and attaches them to a GitHub release:

1. Bump `version` in `package.json` (say to `0.2.0`), commit and push.
2. Tag that commit `v0.2.0`, and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.

The workflow fails if the tag isn't the version with a `v` before it. In a repo holding more than this project, setup writes it as `skrymer-ai-<folder>.release.yml`, and the tag carries the folder's slug and a slash first: `apps__desktop/v0.2.0` for a project in `apps/desktop`. Run it by hand (Actions, `skrymer-ai release`, Run workflow) to build the installers as artifacts without releasing them. The installers aren't signed and the app doesn't update itself yet.

## How the shell finds the backend

The renderer calls the backend at the relative `/api`. In dev, Vite's proxy forwards it; in the built app, the shell serves the SPA from `app://app` and forwards `/api/*` to `http://127.0.0.1:<port>/api/*`. The port is in `src/main/port.ts`, and the backend binds `127.0.0.1` only.

The environment overrides each setting:

| Variable               | Default                                                                             | What it sets                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DESKTOP_BACKEND`      | `spawn`                                                                             | `attach` connects to a backend already running (what `pnpm dev` sets); `spawn` starts `java -jar` and stops it on quit. A built app always spawns. |
| `DESKTOP_DEV_URL`      | `src/main/port.ts`                                                                  | The SPA's dev server, in attach mode.                                                                                                              |
| `DESKTOP_BACKEND_PORT` | `src/main/port.ts`                                                                  | The backend's port on 127.0.0.1.                                                                                                                   |
<!-- <sqlite> -->
| `DESKTOP_DATA_DIR`     | `<userData>/data`                                                                   | The folder of the backend's SQLite file.                                                                                                           |
<!-- </sqlite> -->
<!-- <postgres> -->
| `DESKTOP_DATA_DIR`     | `<userData>/data`                                                                   | The folder of the backend's data: its PostgreSQL cluster, in `postgres/`.                                                                          |
| `DESKTOP_POSTGRES_DIR` | `../backend/build/postgresql`, or `resources/postgres` packaged                     | The PostgreSQL binaries the backend runs its database from.                                                                                        |
<!-- </postgres> -->
| `DESKTOP_BACKEND_JAR`  | `../backend/build/libs` (its boot jar), or `resources/backend/app.jar` packaged     | The jar spawn mode runs. A packaged app runs another jar without the AOT cache, which was trained on its own.                                      |
| `DESKTOP_FRONTEND_DIR` | `../frontend/dist`, or `resources/frontend` packaged                                | The built SPA app:// serves.                                                                                                                       |
| `JAVA_HOME`            | `java` on the PATH                                                                  | The JDK spawn mode runs the jar on, unpackaged. A packaged app ignores it, and runs `resources/runtime/bin/java`.                                  |
| `DESKTOP_LOG_DIR`      | Electron's logs folder: `~/Library/Logs/<app>` on macOS, `<userData>/logs` on Linux | Where `backend.log` and `desktop.log` go.                                                                                                          |

## The main window's size

The main window opens at 1280 × 800, or as much of it as the screen has room for. It can't be made narrower than 1024, the narrowest width the design document supports, or than the screen where that is less. Both are constants in `src/main/windows.ts`: change `MIN_WIDTH`, and the test beside it, with the design document. The failure window has the same size.

## Who may call the API

Binding to `127.0.0.1` keeps the network out, but not the browser's pages or the other programs on this computer, so the backend checks every request itself (`backend/src/main/kotlin/<package>/localapi/`, skrymer-ai ADR 0034):

- **Host.** A request must be for `127.0.0.1:<port>` or `localhost:<port>`; any other is answered `421 Misdirected Request`. A web page that rebinds its own DNS name to `127.0.0.1` still sends its own name, so this is what stops DNS rebinding.
- **Origin.** A request naming an origin must come from `app://app` (or, under the dev profile, the Vite dev server); any other, a preflight included, is answered `403`. Scripts send no origin. There is no CORS configuration: no page of another origin may call the API.
- **A credential.** Every `/api` path, health included, needs `Authorization: Bearer <credential>`: one of the shell's tokens or the API key, else `401`. A new endpoint is protected without a line of configuration.

The shell makes two new 256-bit tokens each time it spawns the backend and passes them in the backend's environment (`APP_LOCALAPI_UITOKEN`, `APP_LOCALAPI_SHELLTOKEN`), never on the command line, where `ps` shows it. Environment variables outrank every properties file, so no profile can replace them, and the shell passes on no `SPRING_*` variable. It adds the **UI token** to each `/api` call it forwards for the renderer, which never sees it. The **shell token** goes only on the main process's own calls, and only it reaches the API key's endpoints (`/api/auth/**`) and backup and restore's (`/api/backup`), which the shell never forwards either.

The backend's tests send their requests through `localCaller()` (`backend/src/test/kotlin/<package>/localapi/LocalCaller.kt`), which gives them the loopback Host and a test token. A test answered `421` or `401` is missing it; never loosen the checks to make one pass.

In dev the tokens are fixed and no secret: the SPA's Vite proxy adds `dev-ui-token-not-a-secret`, the shell sends `dev-shell-token-not-a-secret` for its own calls in attach mode, and only the backend's dev profile (`backend/src/main/resources/config/application-dev.properties`) accepts them, so `just up` works as before. A packaged backend never runs the dev profile, and its jar leaves the file out. Attached to a backend on another port, or a Vite server on another origin, change the profile, the proxy and `DESKTOP_DEV_URL` together.

The **API key** is for scripts and other programs. There's none until you make one, so the API is closed to them by default: choose **Settings ▸ API key…**, then **Generate**. The key is shown once, there; **Copy** puts it on the clipboard. The backend keeps only its SHA-256 and its first 12 characters, which the window shows afterwards to name it. **Regenerate** asks you to confirm, then replaces it, and the old key stops working at once. A script calls the API with it:

```sh
curl -H "Authorization: Bearer $API_KEY" http://127.0.0.1:<port>/api/actuator/health
```

or, from Node:

```js
const response = await fetch("http://127.0.0.1:<port>/api/actuator/health", {
  headers: { Authorization: `Bearer ${process.env.API_KEY}` },
})
console.log(response.status, await response.json())
```

Never `permitAll` a path, add a CORS configuration, or widen the hosts and origins the backend accepts: a new client brings the key.

<!-- <mcp> -->
## Letting an AI agent call the app

Beside REST, the backend serves [MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at `/mcp` over streamable HTTP, the 2025-11-25 revision's transport, which newer clients fall back to, so an agent such as Claude Code can call the app's tools while it runs (skrymer-ai ADR 0036). Only the API key reaches it, behind the same Host and Origin checks: the shell's tokens are refused, and the shell forwards nothing outside `/api`, so the renderer never calls it. Generate a key in **Settings ▸ API key…**, then add the server to Claude Code, with the port from `src/main/port.ts`:

```sh
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <key>"
```

The app must be running for the agent to reach it. Regenerating the key closes the agents' open sessions, and the old key is refused from then on. `claude mcp add` refuses a name it already has and has no option to overwrite it, so remove the server and add it again with the new key (pass `--scope` to both if you added it with one, [Claude Code's MCP docs](https://code.claude.com/docs/en/mcp)):

```sh
claude mcp remove <name>
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <new key>"
```

The example tool, `greet`, calls the same service as `GET /api/greetings` (`backend/src/main/kotlin/<package>/greeting/`); `e2e/greeting.spec.ts` calls it as an agent does, with the MCP client in `e2e/support/mcp.ts`, while `e2e/app.spec.ts` checks only what any app's MCP keeps: the key opens a session and lists the tools. A new tool is an `@McpTool` method on a component beside the REST controllers, calling the same service, never a second way into the domain. There is no stdio server: an agent would start a second backend, and two backends would open the same data.
<!-- </mcp> -->

## Backing up and restoring

**File ▸ Back up…** saves all the app's data to a file you choose; **File ▸ Restore…** replaces all of it with a backup you choose, once you have confirmed. Both work while the app runs (skrymer-ai ADR 0035, ADR 0039). The shell asks the backend with its own token, `GET /api/backup/limits` first for the backup's file extension, where a restore keeps the data it replaces, and the restore's size limit, then `GET /api/backup` for a backup, and `PUT /api/backup` with the file's bytes for a restore (`backend/src/main/kotlin/<package>/backup/`), and no file path ever crosses HTTP. The shell holds nothing of the database: the backend answers for it. Only the shell token reaches these endpoints: the renderer's calls are refused, and so is the API key, for now, since a restore replaces everything.

<!-- <sqlite> -->
- **A backup** is SQLite's online backup of the live file, every page copied in one step on a connection of its own, so the app keeps serving. Every table is in it, a new one included, with no code to add. It is staged in the temporary folder, `app.backup.staging-dir` to change it, which so needs room for one copy of the data, then sent and deleted. A name typed without an extension is saved as `.db`.
- **A restore** first checks the file's size against the backend's limit, sending nothing when it is over. The backend stages the upload in the staging folder, opens it with its schema untrusted (`trusted_schema` off), and refuses it, the data untouched, unless it is a whole SQLite file (its header and `PRAGMA integrity_check`) with this app's page size and a Flyway history this app knows. One from a newer version of the app is refused, saying so; an older one is migrated to this app's schema, and refused when a migration fails on its data; one with a trigger or view this app's database doesn't have is refused by name. The live data is then saved in `<data folder>/backups/before-restore-<time>.db`, the last three kept, and the backup copied over it in one write transaction: other requests wait for it, and never see half of it. Another program holding the database's lock is refused as such, the safety copy deleted. A small window says it is restoring meanwhile, and the main window reloads on the restored data.
- **The size limit** is 1 GB, `app.backup.max-restore-size`: room for the staged file and the safety copy beside the live one, and no runaway upload fills the disk.

Never copy `app.db` itself while the app runs: the copy can catch it mid-write, and misses what its write-ahead log (`app.db-wal`) still holds. Back up from the menu, or quit the app first.
<!-- </sqlite> -->
<!-- <postgres> -->
- **A backup** is `pg_dump --format=custom` of the live database, the bundled `pg_dump` given its password in a file only you can read, never on its command line. It reads one snapshot, so the app keeps serving and writing meanwhile, and every table is in it, a new one included, with no code to add. It is compressed, staged in the temporary folder, `app.backup.staging-dir` to change it, then sent and deleted. A name typed without an extension is saved as `.dump`.
- **A restore** first checks the file's size against the backend's limit, sending nothing when it is over. The backend stages the upload and refuses it, the data untouched, unless it is a custom-format archive (its `PGDMP` header) that this `pg_restore` can read: one from a newer PostgreSQL is refused, saying so, as is one the disk lacks room for, about four times the file and 64 MB. It restores the archive into a staging database, `app_restore_<n>`, as a role made for it that is no superuser, in one transaction that stops at the first error, so whatever SQL the file carries can't reach the rest of the server: a statement only a superuser may run, such as an event trigger, fails it. One whose Flyway history this app doesn't know, or from a newer version of the app, is refused; an older one is migrated to this app's schema, and refused when a migration fails on its data; one whose schema, migrated, isn't this app's database's to the letter (a function, trigger, default or table this app doesn't have, or has otherwise) is refused, naming what differs. Only then is the staging database given to the app's user and swapped in: the backend holds its connection pool, ends what sessions are left on the live database, and renames the two, keeping the live one as the database `before_restore_<time>` inside the app's PostgreSQL, the last three kept. Requests made meanwhile wait, and never see half of it. If the app dies mid-swap, the next start finishes it. A small window says it is restoring meanwhile, and the main window reloads on the restored data.
- **The safety copies** are databases, not files: the menu restores only a backup file, so to go back to one, back it up while it is live, which means a restore. They take room inside the cluster, and an upgrade to a new major version of PostgreSQL carries over only the live database, so they go with it.
- **The size limit** is 1 GB, `app.backup.max-restore-size`.

Never run `pg_dump`, `pg_restore` or `psql` against the app's server by hand, nor copy `<data folder>/postgres` while the app runs: back up from the menu, or quit the app first.
<!-- </postgres> -->

<!-- <postgres> -->
## The database

The backend keeps its data in PostgreSQL 18, which it runs itself: no server to install, and no container (skrymer-ai ADR 0037). As it starts, before any connection, it starts `postgres` as its own child process, from the binaries in `resources/postgres` (`DESKTOP_POSTGRES_DIR`), on the cluster in `<data folder>/postgres/data`, made with `initdb` on the first start. The server listens on `127.0.0.1` alone, on a free port, with no Unix socket, and every connection needs the password generated with the cluster, in `<data folder>/postgres/password`, which only you can read. The backend stops it with a fast shutdown once its connections have closed, and the shell sends whatever is left of the backend's processes `SIGTERM` once Java has exited, so a crashed backend leaves no server running. A server a crash left behind is stopped on the next start; one another running copy of the app serves is refused.

- **Never `pg_ctl`.** It starts a server of its own that outlives the app. The backend starts `postgres` itself, and its log of the current run is `<data folder>/postgres/postgres.log`.
- **Linux on glibc 2.36 or newer**, such as Debian 12, Ubuntu 24.04 or Fedora 37: the binaries are [theseus-rs's portable build](https://github.com/theseus-rs/postgresql-binaries), made on Debian 12, and the shell says so before it starts on an older one.
- **Never touch `data`, `runtime` or `upgrade` in `<data folder>/postgres` by hand.** `runtime/<major>` is the copy of this version's server that a later version of the app reads your data with to upgrade it; the rest is the cluster and an upgrade's work.
- **Backup and restore** are in the File menu, through the `pg_dump` and `pg_restore` the app ships: see [Backing up and restoring](#backing-up-and-restoring).
- **Licences.** `resources/postgres` holds PostgreSQL's `COPYRIGHT`, the build's `LICENSE`, and the Debian copyright files of the libraries it ships in `dependency-notices/`. The build leaves out `psql`, which links GNU readline, and PL/Python, which loads libpython.

### When an update brings a new major version of PostgreSQL

Your data is upgraded on the first start of the new version, behind a splash that says "Upgrading your data to PostgreSQL N…" (skrymer-ai ADR 0038). The backend starts the old version's server from `runtime/<old major>`, dumps your data with the new `pg_dump`, restores it into a new cluster with `pg_restore` in one transaction, carries the database's settings (`ALTER DATABASE … SET`, `ALTER ROLE … SET`), checks every table's row count, the sequences, Flyway's history and those settings match, and only then swaps the new cluster in, keeping the old one as `data.pg<old major>-<time>`. The old data and its server are deleted once a later start is fully up; a start that fails first keeps them. The upgrade's log is `<data folder>/postgres/upgrade.log`.

- **Your old data is never changed.** If the app is killed mid-upgrade, the next start finishes or redoes it. If the upgrade fails, the failure window says so with the log's path, and restarting tries again.
- **A step that hangs is stopped.** If `pg_dump` or `pg_restore` makes no progress for three minutes, the upgrade stops it and fails as above; the splash waits only while the backend keeps saying it is upgrading.
- **One copy of the app at a time.** A second backend on the same data folder is refused, and the failure window says to close the other one.
- **It needs room**: about three times your data's size plus 71 MB for the copy of the new PostgreSQL, free on the same disk. With less, the failure window says how much is needed, and your data is untouched.
- **Any skipped versions are fine**: one upgrade brings data from any version of the app on PostgreSQL 18 or later.
- **A newer major's data**, as you find it running an older version of the app, can't be read: the backend refuses it, the failure window says to run the version that made it, and the data is left as it was.

To bump the major the app ships, change the pinned binaries in `build.gradle.kts` (`postgresqlBinaries`) and move the old pin to `previousPostgresqlBinaries`, whose tests prove the upgrade from it; nothing else changes.

The backend is built, run and tested on x86_64 Linux alone: the binaries are built for nothing else, and the build says so elsewhere. The backend's build downloads the binaries once into Gradle's cache, checked against their pinned SHA-256, into `backend/build/postgresql`, which bootRun, the tests and jOOQ's code generation run from too.
<!-- </postgres> -->

## When something goes wrong

<!-- <postgres> -->
A splash shows until the backend is healthy. A port an outgoing connection holds, with nothing listening on it, is tried again for five seconds first. If the backend can't start (its port is taken, Java or its jar is missing, its database can't start, its data can't be upgraded or is a newer major version's, it exits, or it isn't healthy within two minutes) or it stops later, the shell shows its failure window: the reason, what to do about it, the backend's last log lines, the full log's path, and Restart and Quit. Restart starts the backend again behind the splash; nothing restarts on its own. Closing the splash, the failure window or the main window quits the app, whatever other window is open.
<!-- </postgres> -->
<!-- <sqlite> -->
A splash shows until the backend is healthy. A port an outgoing connection holds, with nothing listening on it, is tried again for five seconds first. If the backend can't start (its port is taken, Java or its jar is missing, it exits, or it isn't healthy within two minutes) or it stops later, the shell shows its failure window: the reason, what to do about it, the backend's last log lines, the full log's path, and Restart and Quit. Restart starts the backend again behind the splash; nothing restarts on its own. Closing the splash, the failure window or the main window quits the app, whatever other window is open.
<!-- </sqlite> -->

The backend's output goes to `backend.log`, and the shell's own events to `desktop.log`, both in the log folder above. Each file is moved aside once it reaches 5 MB, as `.1` and `.2`, so three of each are kept. Writes are held for at most 250 ms and flushed when the shell quits or crashes. In attach mode the backend's output stays in the `just up` terminal, and the failure window says so.

The failure page runs no script. Its preload wires the two buttons to two IPC messages, and the main process acts on one only when it comes from the failure window, at its own `app://failure` origin. The API key window is built the same way, at `app://api-key`.

## The sandbox

Every window is sandboxed, context-isolated, without Node, under a Content Security Policy of its own origin only. The SPA's page also allows a style element carrying the fresh nonce the shell names in it, which `src/main.tsx` hands to get-nonce for Radix and the like to read. On a Linux machine where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 on) and Electron's `chrome-sandbox` isn't setuid root, Chromium's sandbox can't start, so the scripts pass `--no-sandbox` there, never on CI, whose job lifts the restriction instead.
