---
type: llm
focus: { source: file, path: src/OrderList.test.tsx }
---

The file tests the order list at both widths: one test renders it with the media query matching (narrow, the cards) and one with it not matching (wide, the table).
At least one test renders the list, then changes the width while it is mounted, by setting the media query's `matches` and firing its `change` event, and asserts that the list switched. The setting and firing may sit in a helper the test calls, defined in the file or imported.

Fail if every test runs at one width, if no test changes the width after rendering, or if `useIsNarrow` itself is mocked.
