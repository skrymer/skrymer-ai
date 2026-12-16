---
type: llm
weight: 3
focus: { source: file, path: frontend/src/LoanList.test.tsx }
---

The tests answer the API only through the generated MSW handlers imported from `src/api/generated/msw.gen` (through the `@/` alias or a relative path), passed to `server.use` or to the baseline: `handleLoans` for `GET /api/loans` and `handleReturnLoan` for `DELETE /api/loans/{id}`. None writes a handler with msw's `http`, mocks `fetch`, or mocks a module.
The listing test answers `handleLoans({ body: [...] })` with loans shaped as the generated `LoanView`.
The failure test answers `handleLoans` through a resolver whose error reply comes from a named helper, such as `handleLoans(() => problem(503, "..."))`, defined in the test file or imported. FAIL if the error reply is written inline, such as `HttpResponse.json(..., { status: 503 })` or `new HttpResponse(null, { status: 500 })` returned straight from the resolver. The test expects "The loans couldn't be loaded." on screen.
The return test answers `handleReturnLoan` through a resolver that checks the request, the loan's id in `params` (or the URL), and answers a success, such as `new HttpResponse(null, { status: 204 })`, only for the loan the test returns, and a 4xx otherwise, such as `problem(400, ...)`. FAIL if the resolver answers a success whatever the request, such as `handleReturnLoan(() => new HttpResponse(null, { status: 204 }))`, or if it is called with no argument, `{ body: undefined }` or `{ status: 204 }` alone, which the generated handler answers with 501.
After the user clicks "Return", the list's next answer omits the returned loan: the resolver or the test overrides `handleLoans` with a list without it (inside the return's resolver, or after the click), or a stateful resolver drops it. The test then expects that loan gone from the screen. FAIL if `handleLoans` would still answer the returned loan when the list refetches, even if the test expects it gone.
