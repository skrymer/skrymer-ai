import { http, HttpResponse } from "msw"

// The baseline: one file per API resource, spread in here. The last handler fails any API
// request the ones above let fall through.
export const handlers = [
  http.all("*/api/*", ({ request }) =>
    HttpResponse.json(
      {
        message: `No handler for ${request.method} ${new URL(request.url).pathname}`,
      },
      // The Playwright fixture (e2e/support/network.ts) fails a spec on a response carrying this.
      { status: 501, headers: { "x-no-handler": "true" } }
    )
  ),
]
