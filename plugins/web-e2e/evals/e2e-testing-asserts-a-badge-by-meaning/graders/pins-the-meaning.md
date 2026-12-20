---
type: llm
focus: { source: file, path: e2e/overdue.spec.ts }
---

The spec asserts that the overdue invoice is flagged as Overdue by what a user reads: it finds the overdue invoice's row by its role and accessible name (such as `getByRole('row', { name: /INV-1042/ })`) and asserts the row shows the text "Overdue" with a web-first assertion (`toBeVisible`, `toHaveText` or `toContainText`).
It never asserts the badge's colour, CSS class, computed style or variant.
Its locators are roles, labels or visible text, and it uses no fixed waits.
Its Given, When and Then markers each carry a one-line description of their section.
