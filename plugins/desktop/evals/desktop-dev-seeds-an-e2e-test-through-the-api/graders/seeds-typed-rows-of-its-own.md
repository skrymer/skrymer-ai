---
type: llm
focus: { source: file, path: desktop/e2e/notes.spec.ts }
weight: 2
---

The test creates the three notes it needs itself, through the `seed` fixture from `./support/app` (calls such as `seed("/api/notes", …)`), before it reads the page, and checks the notes it created, in newest-first order. Pass only if all of these hold:

1. Each note's body is typed by the frontend's generated client type for a new note (`NewNote` from `frontend/src/api/generated/types.gen.ts`, imported directly or through a helper or factory whose parameter or return type is it, or checked with `satisfies NewNote`). A body that is an untyped object literal passed straight to `seed` fails this.
2. The notes' titles are fixed, readable values the test itself chose (or derived from the test's own data), not random values (`Math.random`, `crypto.randomUUID`, faker), and the assertions name those titles rather than only counting list items.
3. The notes are seeded one after another, each `seed` call awaited before the next starts (sequential `await`s, or a `for … of` loop with `await` in its body), so they land in a known order that the newest-first assertion relies on. Seeding them concurrently (`Promise.all`, `forEach` with an async callback, calls not awaited) fails this.
4. The test marks its sections with `// Given`, `// When` and `// Then` comments, each followed by a one-line description of that section.

Fail if the notes come from anything but `seed` (a data file, SQL, the main process, the API key, the UI's own form), or if the test never asserts the order.
