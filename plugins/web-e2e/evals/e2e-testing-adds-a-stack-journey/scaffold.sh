#!/usr/bin/env bash
# A frontend as the new-project wizard scaffolds it beside a backend compose runs: the mocked
# Playwright specs, and the `stack` project, whose setup brings the compose app up on a fresh
# database, with a greeting fixture, a smoke test and a greeting journey, each starter as the wizard
# writes it; greetings store nothing, so nothing in it yet keeps one test's data apart from
# another's. The app has since gained notes: `POST /api/notes` adds one, `GET /api/notes` lists
# every note, newest first, and the home page shows the list under a form that adds one. Nothing is
# installed.
set -euo pipefail
mkdir -p src/api/generated src/features/notes e2e/support e2e/stack/support test/mocks/handlers
cat > package.json <<'JSON'
{
  "name": "initech-notes",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "test:e2e": "playwright test", "test:e2e:stack": "STACK=1 playwright test --project=stack", "generate:api": "openapi-ts" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0", "@tanstack/react-query": "^5.90.0" },
  "devDependencies": { "@playwright/test": "^1.56.0", "@msw/playwright": "^0.7.0", "msw": "^3.0.1", "@hey-api/openapi-ts": "^0.99.0", "typescript": "^6.0.0", "vite": "^8.0.0" }
}
JSON
cat > dev-port.ts <<'SCAFFOLD_EOF'
// The dev server's port, this project's own, so another project's dev server never stands in for it.
export const DEV_PORT = 24321
SCAFFOLD_EOF
cat > playwright.config.ts <<'SCAFFOLD_EOF'
import { defineConfig, devices } from "@playwright/test"
import { DEV_PORT } from "./dev-port"
import { STACK_FILES, STACK_URL } from "./e2e/stack/support/stack"

// The stack projects drive the real backend, which needs Docker and rebuilds the images, so they run
// only in CI, in the sign-off, which sets SKRYMER_AI_SIGN_OFF, and through `pnpm test:e2e:stack`,
// which sets STACK. Any other `playwright test`, such as the dev loop's, runs the mocked specs alone.
const STACK = Boolean(
  process.env.CI || process.env.STACK || process.env.SKRYMER_AI_SIGN_OFF
)

// Playwright hides a headless Chromium's scrollbars, which would make a page that scrolls wider here
// than in a user's browser.
const CHROMIUM = {
  ...devices["Desktop Chrome"],
  launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
}

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // A build that hangs, or a stack that never turns healthy, fails the run instead of holding it.
  ...(STACK && { globalTimeout: 30 * 60_000 }),
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: { baseURL: `http://localhost:${DEV_PORT}`, trace: "on-first-retry" },
  projects: [
    // The mocked specs: the dev server, every API call answered by the shared MSW handlers.
    // Error, empty and edge states belong here, where they are cheap and deterministic.
    {
      name: "chromium",
      testIgnore: STACK_FILES,
      use: CHROMIUM,
    },
    // The stack specs: happy paths and smoke tests against the real backend, on a database of
    // their own that the setup project brings up and the teardown project removes. Neither retries:
    // a second build fails as the first did, only later.
    ...(STACK
      ? [
          {
            name: "stack-up",
            testDir: "./e2e/stack",
            testMatch: "stack.setup.ts",
            retries: 0,
            teardown: "stack-down",
          },
          {
            name: "stack-down",
            testDir: "./e2e/stack",
            testMatch: "stack.teardown.ts",
            retries: 0,
          },
          {
            name: "stack",
            testDir: "./e2e/stack",
            dependencies: ["stack-up"],
            use: { ...CHROMIUM, baseURL: STACK_URL },
          },
        ]
      : []),
  ],
  webServer: {
    command: "pnpm dev",
    url: `http://localhost:${DEV_PORT}`,
    reuseExistingServer: !process.env.CI,
  },
})
SCAFFOLD_EOF
cat > e2e/stack/support/stack.ts <<'SCAFFOLD_EOF'
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import {
  closeSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"

// The stack the stack specs drive: the repo's compose app under its production overlay, which runs
// the images the roots' Dockerfiles build, seeds nothing and publishes only the frontend's port. It
// runs as a compose project of its own, so its volumes, the database's among them, are new each run
// and are removed after it: no test deletes rows, and none reads another run's.
const REPO = resolve(import.meta.dirname, "../../../..")
const FILES = ["compose.yaml", "compose.prod.yaml"]
const DOWN = ["down", "--volumes", "--remove-orphans"]

/** The stack specs' folder, matched by its absolute path, so a checkout under a folder named stack keeps its mocked specs mocked. */
export const STACK_FILES = new RegExp(
  `^${resolve(import.meta.dirname, "..").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`
)

/** The checkout's compose project: its folder's name as compose allows one, and a hash of its path, so parallel worktrees never share a stack. */
const folder = basename(REPO)
  .toLowerCase()
  .replace(/[^a-z0-9_-]+/g, "-")
  .replace(/^[^a-z0-9]+/, "")
export const PROJECT = `${folder || "app"}-${createHash("sha256").update(REPO).digest("hex").slice(0, 8)}-stack`

// The run and the loopback port the stack publishes on, chosen once by the runner, which loads this
// file with the config before any worker starts, and inherited by its workers through the environment.
const RUN = (process.env.STACK_RUN ??= String(process.pid))
const PORT = (process.env.STACK_PORT ??= String(await freePort()))

/** Where the stack project's specs reach the app: nginx in the frontend's image, proxying /api/ to the backend. */
export const STACK_URL = `http://127.0.0.1:${PORT}`

/** The file naming the run whose stack is up in this checkout. */
export const LOCK = join(tmpdir(), `${PROJECT}.lock`)

function freePort() {
  return new Promise<number>((done, fail) => {
    const server = createServer().once("error", fail)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })
}

/**
 * What the production overlay requires, set for this run: each `<SERVICE>_IMAGE` to the image built
 * here, each secret to a throwaway one, since the database lives only as long as the run, and each
 * published port to loopback, the frontend's at STACK_URL and any other wherever Docker puts it.
 */
function environment() {
  const overlay = readFileSync(resolve(REPO, "compose.prod.yaml"), "utf8")
  const names = (pattern: RegExp) =>
    [...overlay.matchAll(pattern)].map(([, name]) => name)
  const image = (name: string) =>
    `${PROJECT}-${name.slice(0, -"_IMAGE".length).toLowerCase().replaceAll("_", "-")}`
  const required = names(/\$\{([A-Z][A-Z0-9_]*):\?/g).map((name) => [
    name,
    name.endsWith("_IMAGE") ? image(name) : "stack-e2e",
  ])
  const published = names(/\$\{([A-Z][A-Z0-9_]*_PORT):-/g).map((name) => [
    name,
    name === "FRONTEND_PORT" ? `127.0.0.1:${PORT}` : "127.0.0.1:",
  ])
  return { ...process.env, ...Object.fromEntries([...required, ...published]) }
}

/** Runs `docker compose [args]` over [files] in the stack's project, without blocking the worker, its output to [log] when given. */
function compose(files: string[], args: string[], log?: string) {
  const named = files.flatMap((file) => ["--file", file])
  const output = log === undefined ? "inherit" : openSync(log, "w")
  return new Promise<void>((done, fail) => {
    const child = spawn(
      "docker",
      ["compose", "--project-name", PROJECT, ...named, ...args],
      {
        cwd: REPO,
        env: environment(),
        stdio: ["ignore", output, "inherit"],
      }
    )
    child.once("error", fail)
    child.once("close", (code, signal) => {
      if (typeof output === "number") closeSync(output)
      if (code === 0) done()
      else
        fail(
          new Error(
            `docker compose ${args.join(" ")} failed (${signal ?? `exit ${code}`})`
          )
        )
    })
  })
}

const holder = () => {
  try {
    return readFileSync(LOCK, "utf8").trim()
  } catch {
    return undefined
  }
}

const alive = (pid: string) => {
  try {
    process.kill(Number(pid), 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** Whether this run holds the checkout's stack. */
export const claimed = () => holder() === RUN

/** Claims the checkout's stack for this run; fails while another live run holds it, and takes it from a stopped one. */
export function claim() {
  try {
    writeFileSync(LOCK, RUN, { flag: "wx" })
    return
  } catch {
    // Held already: by this run, by a live one, or by one stopped before its teardown.
  }
  const current = holder()
  if (current && current !== RUN && alive(current))
    throw new Error(
      `Another Playwright run (pid ${current}) has this checkout's stack up: wait for it to finish, or stop it.`
    )
  writeFileSync(LOCK, RUN)
}

/** Builds the roots' images and brings the app up on a fresh database, once it is healthy. */
export async function stackUp() {
  claim()
  // A run stopped before its teardown leaves its containers and volumes behind.
  await compose(FILES, DOWN)
  await compose(["compose.yaml"], ["build"])
  await compose(FILES, [
    "up",
    "--detach",
    "--wait",
    "--wait-timeout",
    "600",
    "frontend",
  ])
}

/** Writes the stack's logs to [log], then stops it and removes its volumes; another run's stack is left alone. Whether it took this run's down. */
export async function stackDown(log: string) {
  if (!claimed()) return false
  const logged = await compose(FILES, ["logs", "--no-color"], log).then(
    () => undefined,
    (error: Error) => error
  )
  try {
    await compose(FILES, DOWN)
  } finally {
    rmSync(LOCK, { force: true })
  }
  if (logged) throw logged
  return true
}
SCAFFOLD_EOF
cat > e2e/stack/stack.setup.ts <<'SCAFFOLD_EOF'
import { test as setup } from "@playwright/test"
import { stackUp } from "./support/stack"

setup("the stack is up on a fresh database", async () => {
  // Building the images is most of it, and a cold build downloads every dependency.
  setup.setTimeout(15 * 60_000)
  await stackUp()
})
SCAFFOLD_EOF
cat > e2e/stack/stack.teardown.ts <<'SCAFFOLD_EOF'
import { test as teardown } from "@playwright/test"
import { stackDown } from "./support/stack"

teardown("the stack and its database are gone", async () => {
  teardown.setTimeout(2 * 60_000)
  // The stack's logs, the backend's among them, go into test-results/ and the report first.
  const log = teardown.info().outputPath("compose.log")
  if (await stackDown(log))
    await teardown
      .info()
      .attach("compose.log", { path: log, contentType: "text/plain" })
})
SCAFFOLD_EOF
# The starter's fixtures, word for word but for the `unique` helper and its counter, left out so
# the spec's author works out keys unique to each test; the react pack's tests hold the rest equal.
cat > e2e/stack/support/fixtures.ts <<'SCAFFOLD_EOF'
import { test as base, expect } from "@playwright/test"
import type {
  GreetData,
  GreetResponse,
} from "../../../src/api/generated/types.gen"

// Every stack spec imports this test. Its fixtures reach the real backend through the `request`
// fixture, which shares the project's baseURL and shows each call in the trace, never through the
// UI, a test-only endpoint or the database. Bodies and answers are typed by the generated client's
// types, so a contract change breaks them at compile time, as it breaks the MSW handlers. A fixture
// that creates rows gives each a key from `unique`. The starter app stores nothing and signs no one
// in, so it has no owner fixture and no sign-in smoke test yet: once it has users, add a worker
// fixture that creates one owner keyed by `workerInfo.parallelIndex`, create rows under it, and sign
// in through the API.
type Greetings = {
  /** The greeting the backend answers for [name]. */
  greet: (name: string) => Promise<GreetResponse>
}

export const test = base.extend<{ greetings: Greetings }>({
  greetings: async ({ request }, use) => {
    await use({
      greet: async (name) => {
        const params = { name } satisfies GreetData["query"]
        const response = await request.get("/api/greetings", { params })
        await expect(response).toBeOK()
        return (await response.json()) as GreetResponse
      },
    })
  },
})
export { expect }
SCAFFOLD_EOF
cat > e2e/stack/smoke.spec.ts <<'SCAFFOLD_EOF'
import { expect, test } from "./support/fixtures"

test("the app boots against the real backend", async ({ page }) => {
  // Given the stack on its fresh database, When the user opens the app
  await page.goto("/")
  // Then the heading shows, and the greeting the backend answers for no name
  await expect(
    page.getByRole("heading", { name: "Project ready!" })
  ).toBeVisible()
  await expect(page.getByRole("status")).toHaveText("Hello, world!")
})
SCAFFOLD_EOF
cat > e2e/stack/greeting.spec.ts <<'SCAFFOLD_EOF'
import { expect, test } from "./support/fixtures"

test("a visitor greets someone by name", async ({ page }) => {
  // Given the starter screen, served by the stack against the real backend
  await page.goto("/")
  // When the visitor enters a name and asks for the greeting
  await page.getByLabel("Name").fill("Ada")
  await page.getByRole("button", { name: "Greet" }).click()
  // Then the screen shows the backend's greeting for that name, asked for through the generated client
  await expect(page.getByRole("status")).toHaveText("Hello, Ada!")
})
SCAFFOLD_EOF
cat > e2e/support/network.ts <<'TS'
import { test as base } from "@playwright/test"
import { defineNetworkFixture, type NetworkFixture } from "@msw/playwright"
import { handlers } from "../../test/mocks/handlers"

// Every mocked spec imports this test, so the browser's API calls are answered by the same
// handlers Vitest uses.
export const test = base.extend<{ network: NetworkFixture }>({
  network: [
    async ({ context }, use) => {
      const network = defineNetworkFixture({ context, handlers })
      await network.enable()
      await use(network)
      await network.disable()
    },
    { auto: true },
  ],
})
export { expect } from "@playwright/test"
TS
cat > test/mocks/handlers/index.ts <<'TS'
import { http, HttpResponse } from "msw"
import { handleGreet, handleListNotes } from "../../../src/api/generated/msw.gen"

// The baseline. The last handler fails any API request the ones above let fall through.
export const handlers = [
  handleGreet({ body: { message: "Hello, world!" } }),
  handleListNotes({ body: [] }),
  http.all("*/api/*", ({ request }) =>
    HttpResponse.json({ message: `No handler for ${request.method} ${new URL(request.url).pathname}` }, { status: 501 })
  ),
]
TS
cat > src/api/generated/types.gen.ts <<'TS'
// This file is auto-generated by @hey-api/openapi-ts

export type Greeting = {
    message: string;
};

export type NoteCreate = {
    body: string;
};

export type Note = {
    id: number;
    body: string;
    createdAt: string;
};

export type GreetData = {
    body?: never;
    path?: never;
    query?: {
        name?: string;
    };
    url: '/api/greetings';
};

export type GreetResponses = {
    200: Greeting;
};

export type GreetResponse = GreetResponses[keyof GreetResponses];

export type ListNotesData = {
    body?: never;
    path?: never;
    query?: never;
    url: '/api/notes';
};

export type ListNotesResponses = {
    /**
     * Every note, newest first
     */
    200: Array<Note>;
};

export type ListNotesResponse = ListNotesResponses[keyof ListNotesResponses];

export type AddNoteData = {
    body: NoteCreate;
    path?: never;
    query?: never;
    url: '/api/notes';
};

export type AddNoteResponses = {
    /**
     * Created
     */
    201: Note;
};

export type AddNoteResponse = AddNoteResponses[keyof AddNoteResponses];
TS
cat > src/features/notes/Notes.tsx <<'TSX'
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { addNoteMutation, listNotesOptions, listNotesQueryKey } from "@/api/generated/@tanstack/react-query.gen"

// The notes on the home page: a form that adds one, and every note, newest first.
export function Notes() {
  const [draft, setDraft] = useState("")
  const queryClient = useQueryClient()
  const notes = useQuery(listNotesOptions())
  const add = useMutation({
    ...addNoteMutation(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listNotesQueryKey() }),
  })

  return (
    <section aria-label="Notes">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          add.mutate({ body: { body: draft } })
          setDraft("")
        }}
      >
        <label>
          New note
          <input value={draft} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <button type="submit">Add note</button>
      </form>
      {notes.isSuccess && (
        <ul aria-label="Notes list">
          {notes.data.map((note) => (
            <li key={note.id}>{note.body}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
TSX
