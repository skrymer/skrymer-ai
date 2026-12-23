# The API client, generated from the OpenAPI document

A frontend beside a REST backend calls it through the client that [Hey API](https://heyapi.dev/)
generates from the backend's committed OpenAPI document (skrymer-ai ADR 0040). It generates the
fetch client, the SDK, TanStack Query's `queryOptions` and `mutationOptions`, and the MSW handlers
the tests answer with, into `src/api/generated`. That folder is committed, and nothing edits it by
hand. This page covers the setup, for a project set up by hand, and the tests, which mock the API
through the generated handlers.

## Setup

The wizard installs the pins, writes the config, the script and the ignores, and generates the
client for a frontend it scaffolds beside a REST backend. It also writes the starter screen, a
`greeting` feature asking for the backend's example endpoint, `GET /api/greetings`, through
`greetOptions`, with the provider, the tests' base URL, the `problem` helper and the baseline
below. Setup names each as a step by hand for a react root beside a backend's document, set up
some other way. Install each
package at its exact version. Hey API is pre-1.0 and asks for an exact pin, so an upgrade is a
deliberate change that reruns the type check. The fetch client is bundled in it, so
`@hey-api/client-fetch` is no dependency.

```sh
pnpm add --save-exact @tanstack/react-query@5.108.7
pnpm add --save-dev --save-exact @hey-api/openapi-ts@0.99.0 typescript@6.0.3
pnpm add --save-dev --save-exact msw@3.0.10
```

The wizard installs msw with the test tooling, for every react app.

Hey API needs TypeScript's JavaScript API, which TypeScript 7 doesn't have: 0.99.0 stops with
`Cannot read properties of undefined (reading 'AnyKeyword')`. Stay on TypeScript 6 until a Hey
API release supports 7.

`openapi-ts.config.ts`, in the root, reads the backend's document from beside it:

```ts
// Hey API generates the API client, its SDK and TanStack Query's options from the backend's
// committed OpenAPI document. `pnpm generate:api` regenerates them: never edit src/api/generated.
import { defineConfig } from "@hey-api/openapi-ts"

export default defineConfig({
  input: "../backend/openapi.json",
  output: "src/api/generated",
  plugins: [
    // A non-2xx rejects a direct SDK call too; the generated query and mutation options throw on their own.
    { name: "@hey-api/client-fetch", throwOnError: true },
    "@hey-api/sdk",
    {
      name: "@tanstack/react-query",
      queryOptions: true,
      mutationOptions: true,
    },
    // The tests answer with the MSW handlers it generates in msw.gen.ts, each typed by the document.
    "msw",
  ],
})
```

Then:

- **package.json** gets `"generate:api": "openapi-ts"`. The check runs it.
- **`eslint.config.js`** ignores the folder: `globalIgnores(["dist", "src/api/generated"])`. The
  generated code uses `any`, and Hey API's docs say to put its output in the tools' ignore files.
  It also spreads web-e2e's MSW lint preset last, `...mswBans({ generatedHandlers: true })` from
  `./eslint/msw-bans.mjs`, so a hand-written msw `http` handler for the app's own API fails lint.
  `/core:setup` copies that file in; web-e2e's msw skill (REFERENCE.md, Lint preset) has the rest.
- **`.prettierignore`** gets `src/api/generated/`, so `pnpm format` leaves the output as generated,
  and `eslint/msw-bans.mjs`, so Prettier leaves the preset's copy as setup writes it.
- **Coverage**, where the root measures it, excludes `src/api/generated/**`.
- **`src/main.tsx`** wraps the app in `<QueryClientProvider client={queryClient}>`, with one
  `QueryClient` made at module level.

Run `pnpm generate:api` and commit `src/api/generated`. The TDD gate, the duplication gate and the
mutation sweep leave the folder alone.

## Regenerating

Run `pnpm generate:api` whenever the backend's `openapi.json` changes, and commit the client with the
change that uses it. Generation is deterministic: a rerun on the same document writes the same bytes.

- **The check** regenerates the client first. It fails when that changed the client, saying to
  commit what changed, and then the type check fails on any code that uses an endpoint or a field
  the document no longer has.
- **The sign-off and CI** also fail on a client that is regenerated but not committed.

## Errors throw

Hey API's `throwOnError` defaults to false: a 4xx resolves with `error` set and `data` undefined. The
generated query and mutation options pass `throwOnError: true` to the SDK themselves, and the config
sets it on the client, so a direct SDK call rejects too. A query that resolved undefined would still
reach its error state, as TanStack Query refuses undefined data, but with the wrong error. A
mutation, though, would succeed. So the mutation's test is the one that fails if errors stop
throwing.

The generated client calls relative URLs (`/api/...`), which the browser resolves and Node's `fetch`
can't parse. So the tests' setup, `test/setup.ts`, points the client at jsdom's page. Without this,
every request fails, and an error test passes for the wrong reason. Files under `test/` belong to
`tsconfig.test.json`, which has no `@/` alias, so they import `src` by a relative path:

```ts
import { client } from "../src/api/generated/client.gen"

// The generated client calls relative URLs, which Node's fetch can't parse: resolve them against jsdom's page.
client.setConfig({ baseUrl: location.origin })
```

A component fetches through the options and shows a failure:

```tsx
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createMutation, notesOptions, notesQueryKey } from "@/api/generated/@tanstack/react-query.gen"

export function Notes() {
  const queryClient = useQueryClient()
  const notes = useQuery(notesOptions())
  // The generated key, as a hand-written ["notes"] matches no generated query.
  const create = useMutation({
    ...createMutation(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notesQueryKey() }),
  })
  if (notes.isPending) return <p>Loading notes</p>
  if (notes.isError) return <p role="alert">The notes couldn't be loaded.</p>
  return (
    <>
      <ul aria-label="Notes">
        {notes.data.map((note) => (
          <li key={note.id}>{note.body}</li>
        ))}
      </ul>
      <button onClick={() => create.mutate({ body: { body: "Hello" } })}>Add a note</button>
      {create.isError && <p role="alert">The note wasn't saved.</p>}
    </>
  )
}
```

## Mocking the API in tests

The `msw` plugin generates `src/api/generated/msw.gen.ts`: one handler factory per operation,
`handle<Operation>`, named for its operationId as the SDK's functions are (`handleNotes` for
`notes`). Each matches its method and path under any origin (`*`), so it answers the client
wherever the tests' base URL points it. Its `body` is the operation's success response type from
the document, and its `status` only that success code, so a handler that drifts from the API fails
`pnpm build`. The tests answer through these handlers, never a `fetch` mocked with `vi.mock` or
`vi.spyOn`, and never a handler written by hand with msw's `http`, whose response no type
checks. Two handlers are the exceptions: the baseline's terminal catch-all, and one for an API
outside the document, such as a third party's. (Hey API marks the plugin "In Progress", and its page shows an older API, `getAllMocks`
and `<operationId>Mock`; what 0.99.0 generates is `handle<Operation>` and `createMswHandlers`.)

- **Unhandled requests fail.** The wizard's `test/setup.ts` starts the server with
  `onUnhandledFrame: "error"`, msw 3's name for msw 2's `onUnhandledRequest`, which msw 3 ignores,
  and resets the handlers after each test, so an override lasts one test. The baseline's last
  handler answers any `*/api/*` request the others let through with a 501, as a handler that
  matches and returns nothing sends the request to the real network.
- **The baseline answers with the generated handlers.** One file per resource under
  `test/mocks/handlers/`, spread into the index before that last handler.
- **A test overrides only what it is about**, with `server.use`: an empty list as a body,
  `handleNotes({ body: [] })`; an error, which the success-only `status` can't express, through a
  resolver. Its body is the one response no type checks, so it comes from one named helper,
  `problem`, as the MSW skill asks of a status the document doesn't type:
  `handleNotes(() => problem(403, "Not allowed"))`.
- **A mutation's handler answers its success only for the right request**, and `problem(400, …)`
  otherwise, as the MSW skill's request rule asks: a fixed reply passes whatever the component
  sends. The path's params and the request body are typed from the document. Called without a
  `body`, a handler answers 501 Not Implemented, a 204's included, so a removal is a resolver too:
  `handleDeleteNote(({ params }) => params.id === "1" ? new HttpResponse(null, { status: 204 }) : problem(400, "Unexpected note"))`.
  After the change, the list answers what the backend would now hold: the resolver overrides the
  list's handler, as the create test below does.
- **Never set `responseFallback: "passthrough"`.** A handler with no body would then let its
  request through, to the baseline's catch-all, which answers 501, or, in a setup without one, to
  the real network: either way the test fails far from the handler that caused it.
- **A document without operations.** For one, 0.99.0 writes `msw.gen.ts` with unused locals, which
  `noUnusedLocals` fails. Every backend the wizard builds serves the example endpoint, so its document
  has an operation from the start. A backend set up by hand with none yet: exclude the file in
  `tsconfig.app.json` (`"exclude": ["src/api/generated/msw.gen.ts"]`) until its first endpoint, and a
  file a test imports is checked anyway.

The baseline, the helper, and the Notes tests that answer through them:

```ts
// test/mocks/handlers/notes.ts
import { handleNotes } from "../../../src/api/generated/msw.gen"

export const notes = [handleNotes({ body: [{ id: 1, body: "Hello" }] })]
```

```ts
// test/mocks/problem.ts
import { HttpResponse } from "msw"

/** An error reply, as Spring's ProblemDetail shapes it: the one response body no generated type checks. */
export function problem(status: number, detail: string) {
  return HttpResponse.json({ status, detail }, { status })
}
```

`renderWithProviders` gives each render a query client of its own, with retries off, so a failed query
fails at once. The tsconfig that covers `test/` needs `"jsx": "react-jsx"` for it. With it in place, add `providers: true` to `testRules({ … })` in the ESLint config:

```tsx
// test/utils.tsx
import type { ReactElement } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render } from "@testing-library/react"

/** Renders [ui] in the app's providers, with a query client of its own, so no cache carries across tests, and retries off, so a failed query fails at once. */
export function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
}
```

```tsx
import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse } from "msw"
import { handleCreate, handleNotes } from "@/api/generated/msw.gen"
import { server } from "../test/mocks/node"
import { problem } from "../test/mocks/problem"
import { renderWithProviders } from "../test/utils"
import { Notes } from "./Notes"

it("shows the notes the API lists", async () => {
  // Given the API lists a note
  server.use(handleNotes({ body: [{ id: 1, body: "Hello" }] }))
  // When the notes render
  renderWithProviders(<Notes />)
  // Then the note is shown
  expect(await screen.findByRole("listitem")).toHaveTextContent("Hello")
})

it("shows an error when the API refuses the notes", async () => {
  // Given the API answers the notes with a 4xx
  server.use(handleNotes(() => problem(403, "Not allowed")))
  // When the notes render
  renderWithProviders(<Notes />)
  // Then the query's error is shown
  expect(await screen.findByRole("alert")).toHaveTextContent("The notes couldn't be loaded.")
})

it("adds a note, after which the list shows it", async () => {
  // Given the API lists no notes, and creates the note the user writes, which the list then holds
  server.use(
    handleNotes({ body: [] }),
    handleCreate(async ({ request }) => {
      const { body } = await request.json()
      if (body !== "Hello") return problem(400, "Unexpected note")
      server.use(handleNotes({ body: [{ id: 2, body }] }))
      return HttpResponse.json({ id: 2, body }, { status: 201 })
    })
  )
  renderWithProviders(<Notes />)
  // When the user adds a note
  await userEvent.setup().click(await screen.findByRole("button", { name: "Add a note" }))
  // Then the list, refetched by the generated key, shows it
  expect(await screen.findByRole("listitem")).toHaveTextContent("Hello")
})

it("shows an error when the API refuses a new note", async () => {
  // Given the API lists no notes and answers a new one with a 4xx
  server.use(
    handleNotes({ body: [] }),
    handleCreate(() => problem(400, "Body is blank"))
  )
  renderWithProviders(<Notes />)
  // When the user adds a note
  await userEvent.setup().click(await screen.findByRole("button", { name: "Add a note" }))
  // Then the mutation's error is shown
  expect(await screen.findByRole("alert")).toHaveTextContent("The note wasn't saved.")
})
```

The success tests prove the client reaches MSW, so the 4xx tests fail only on the 4xx.
