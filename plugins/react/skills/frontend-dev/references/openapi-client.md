# The API client, generated from the OpenAPI document

A frontend beside a REST backend calls it through the client that [Hey API](https://heyapi.dev/)
generates from the backend's committed OpenAPI document (skrymer-ai ADR 0040). It generates the
fetch client, the SDK, and TanStack Query's `queryOptions` and `mutationOptions`, into
`src/api/generated`. That folder is committed, and nothing edits it by hand. This page covers the
setup, for a project set up by hand, and the tests that pin the errors.

## Setup

The wizard installs the pins, writes the config, the script and the ignores, and generates the
client for a frontend it scaffolds beside a REST backend; the provider and the tests' base URL
below are added with the first screen that fetches. Setup names each as a step by hand for a react
root beside a backend's document, set up some other way. Install each
package at its exact version. Hey API is pre-1.0 and asks for an exact pin, so an upgrade is a
deliberate change that reruns the type check. The fetch client is bundled in it, so
`@hey-api/client-fetch` is no dependency.

```sh
pnpm add --save-exact @tanstack/react-query@5.108.7
pnpm add --save-dev --save-exact @hey-api/openapi-ts@0.99.0
```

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
    { name: "@tanstack/react-query", queryOptions: true, mutationOptions: true },
  ],
})
```

Then:

- **package.json** gets `"generate:api": "openapi-ts"`. The check runs it.
- **`eslint.config.js`** ignores the folder: `globalIgnores(["dist", "src/api/generated"])`. The
  generated code uses `any`, and Hey API's docs say to put its output in the tools' ignore files.
- **`.prettierignore`** gets `src/api/generated/`, so `pnpm format` leaves the output as generated.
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
every request fails, and an error test passes for the wrong reason:

```ts
import { client } from "@/api/generated/client.gen"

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

Its tests answer with a 4xx through MSW. Retries are off, so the query fails at once:

```tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http, HttpResponse } from "msw"
import { server } from "../test/mocks/node"
import { Notes } from "./Notes"

function renderNotes() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <Notes />
    </QueryClientProvider>
  )
}

it("shows the notes the API lists", async () => {
  // Given the API lists a note
  server.use(http.get("*/api/notes", () => HttpResponse.json([{ id: 1, body: "Hello" }])))
  // When the notes render
  renderNotes()
  // Then the note is shown
  expect(await screen.findByRole("listitem")).toHaveTextContent("Hello")
})

it("shows an error when the API refuses the notes", async () => {
  // Given the API answers the notes with a 4xx
  server.use(http.get("*/api/notes", () => HttpResponse.json({ detail: "Not allowed" }, { status: 403 })))
  // When the notes render
  renderNotes()
  // Then the query's error is shown
  expect(await screen.findByRole("alert")).toHaveTextContent("The notes couldn't be loaded.")
})

it("shows an error when the API refuses a new note", async () => {
  // Given the API lists no notes and answers a new one with a 4xx
  server.use(
    http.get("*/api/notes", () => HttpResponse.json([])),
    http.post("*/api/notes", () => HttpResponse.json({ detail: "Body is blank" }, { status: 400 }))
  )
  renderNotes()
  // When the user adds a note
  await userEvent.click(await screen.findByRole("button", { name: "Add a note" }))
  // Then the mutation's error is shown
  expect(await screen.findByRole("alert")).toHaveTextContent("The note wasn't saved.")
})
```

The success test proves the client reaches MSW, so the 4xx tests fail only on the 4xx.
