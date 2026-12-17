import { HttpResponse } from "msw"

/** An error reply, as Spring's ProblemDetail shapes it: the one response body no generated type checks. */
export function problem(status: number, detail: string) {
  return HttpResponse.json({ status, detail }, { status })
}
