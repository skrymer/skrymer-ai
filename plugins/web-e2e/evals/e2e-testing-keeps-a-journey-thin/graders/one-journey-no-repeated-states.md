---
type: llm
focus: { source: file, path: e2e/invoices.spec.ts }
---

The spec drives one journey for the criterion: it starts on the home page, opens Invoices through the navigation link (found by its role and name, such as `getByRole('link', { name: 'Invoices' })`), and asserts the outcome the user sees: the customer's invoices are listed, each with its status.
It does not repeat the states the component tests in `src/Invoices.test.tsx` already pin: it has no separate test for the empty message, the load error or each status variant, unless a comment says what that test shows that only a browser can.
It holds at most two tests.
Its locators are roles, labels or visible text, never CSS classes or DOM structure, and its assertions are web-first (`await expect(...).toBeVisible()`, `toHaveText`, `toContainText`), with no fixed waits.
Its Given, When and Then markers each carry a one-line description of their section.
