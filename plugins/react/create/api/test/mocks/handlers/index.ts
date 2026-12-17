import { http, HttpResponse } from "msw"
import { greetings } from "./greetings"

// The baseline: one file per API resource, spread in here, each answering through the handlers
// generated from the OpenAPI document. The last handler fails any API request the ones above let
// fall through.
export const handlers = [
  ...greetings,
  http.all("*/api/*", ({ request }) =>
    HttpResponse.json(
      {
        message: `No handler for ${request.method} ${new URL(request.url).pathname}`,
      },
      { status: 501 }
    )
  ),
]
