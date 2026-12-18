---
type: llm
focus: { source: file, path: e2e/stack/support/fixtures.ts }
---

The file keeps its `greetings` fixture and adds a fixture that creates notes through the app's public API, `POST /api/notes`, with Playwright's `request` fixture (or `page.request`).
The note's body is typed with `NoteCreate` (or `AddNoteData`) and the answer read as `Note` (or `AddNoteResponse`), imported from `src/api/generated/types.gen.ts`, and the fixture checks the response succeeded.
Each note's text is made unique to the test that creates it and to its retry, from `testInfo.testId` (or `test.info().testId`) with `testInfo.retry` (or `workerIndex`) and/or a counter, since a retry's fresh worker restarts any counter, so a test finds its own notes among others' in the shared list.
Nothing it adds deletes the notes after `use()`: the stack's database is new each run, so the fixture has no teardown that calls a delete endpoint.
Nothing it adds writes to the database directly, calls a test-only endpoint such as `/api/test/...`, uses random values (`Math.random`, `Date.now`, `crypto.randomUUID`, Faker), or answers through MSW.
