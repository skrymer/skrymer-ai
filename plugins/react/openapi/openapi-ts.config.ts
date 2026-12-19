// Hey API generates the API client, its SDK and TanStack Query's options from the backend's
// committed OpenAPI document. `pnpm generate:api` regenerates them: never edit src/api/generated.
import { defineConfig } from "@hey-api/openapi-ts"

export default defineConfig({
  input: "{{input}}",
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
