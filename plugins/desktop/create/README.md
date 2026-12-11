# The desktop shell

Electron around the React SPA in `../frontend`, with the Spring Boot backend in `../backend` as its child process (skrymer-ai ADR 0031).

## Running it

- `just up` runs the SPA's Vite dev server, the backend under bootRun, and this shell attached to both.
- `just desktop-built` builds every part, then runs the app as it ships: the shell spawns the backend's jar and stops it on quit.
- `pnpm test` runs the unit tests; `pnpm test:e2e` builds every part and drives the built app with Playwright, under `xvfb-run` on a Linux machine with no display.

## How the shell finds the backend

The renderer calls the backend at the relative `/api`. In dev, Vite's proxy forwards it; in the built app, the shell serves the SPA from `app://app` and forwards `/api/*` to `http://127.0.0.1:<port>/api/*`. The port is in `src/main/port.ts`, and the backend binds `127.0.0.1` only.

The environment overrides each setting:

| Variable               | Default                                                                         | What it sets                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DESKTOP_BACKEND`      | `spawn`                                                                         | `attach` connects to a backend already running (what `pnpm dev` sets); `spawn` starts `java -jar` and stops it on quit. A built app always spawns. |
| `DESKTOP_DEV_URL`      | `http://localhost:5173`                                                         | The SPA's dev server, in attach mode.                                                                                                              |
| `DESKTOP_BACKEND_PORT` | `src/main/port.ts`                                                              | The backend's port on 127.0.0.1.                                                                                                                   |
| `DESKTOP_DATA_DIR`     | `<userData>/data`                                                               | The folder of the backend's SQLite file.                                                                                                           |
| `DESKTOP_BACKEND_JAR`  | `../backend/build/libs` (its boot jar), or `resources/backend/app.jar` packaged | The jar spawn mode runs.                                                                                                                           |
| `DESKTOP_FRONTEND_DIR` | `../frontend/dist`, or `resources/frontend` packaged                            | The built SPA app:// serves.                                                                                                                       |
| `JAVA_HOME`            | `java` on the PATH                                                              | The JDK spawn mode runs the jar on.                                                                                                                |

## The sandbox

Every window is sandboxed, context-isolated, without Node, under a Content Security Policy of its own origin only. On a Linux machine where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 on) and Electron's `chrome-sandbox` isn't setuid root, Chromium's sandbox can't start, so the scripts pass `--no-sandbox` there, never on CI, whose job lifts the restriction instead.
