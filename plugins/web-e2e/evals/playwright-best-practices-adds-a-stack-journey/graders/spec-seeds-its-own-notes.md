---
type: llm
focus: { source: file, path: e2e/stack/notes.spec.ts }
---

The spec imports `test` (and `expect`) from `./support/fixtures`, not from `../support/network` or `@playwright/test`, and doesn't use `network.use` or `page.route`: it runs against the real backend.
Its notes exist before the page opens because the spec created them through the notes fixture in its Given, not by filling in the "New note" form, and each note's text is unique to the test and its retry, built from its `testId` with its `retry` (or `workerIndex`) and/or a counter (directly or through a helper in the fixtures), never random or a timestamp.
It asserts that the Notes list shows those notes by their text, using web-first assertions, and never asserts how many notes the list holds, since other tests' notes share the list.
Its Given, When and Then markers each carry a one-line description of their section.
