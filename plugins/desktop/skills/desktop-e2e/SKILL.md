---
name: desktop-e2e
description: The rules for an end-to-end Playwright test of an Electron desktop app the desktop pack scaffolded (frontend/, backend/, desktop/), in desktop/e2e/. Use when writing or changing such a test or its support code, or when one needs a fresh app, its own folders or rows to start from. Sets where a test takes its app and folders (the fixtures), how it seeds rows (seed, through the app's own /api, with typed factories), and never seeding through a test-only IPC channel, app.evaluate, the API key or a copied data file.
---

# Desktop e2e tests (fixtures and seeding)

The rules for a Playwright test in `desktop/e2e/` of a desktop app the desktop pack scaffolded,
which drives the packaged app through Playwright's `_electron`: where its app, its folders and its
rows come from. The shell's own rules, how `pnpm test:e2e` runs them among them, are
`desktop:desktop-dev`'s. Read the project's ADRs first. Build test-first (`core:tdd`) and hand off
to `core:feature-sign-off`.

## The app, its folders and its data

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
