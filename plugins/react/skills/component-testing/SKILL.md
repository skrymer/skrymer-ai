---
name: component-testing
description: Vitest component and unit testing conventions for a React frontend, using Testing Library (`@testing-library/react` and `@testing-library/user-event`) with the `jest-dom` matchers. Use when writing or editing a Vitest test under a react stack root, or when deciding how to render, query or interact with a component or hook under test.
---

# Component testing

Vitest component and unit tests for a React frontend. Browser end-to-end tests are a separate
concern; `react:frontend-dev` places them in the test layers.

## Guiding principle

> The more your tests resemble the way your software is used, the more confidence they can
> give you.
> — <https://testing-library.com/docs/guiding-principles>

Test observable behaviour through the accessibility tree, never implementation details. A
good test survives any refactor that doesn't change what the user sees or does.

## Quick start

```tsx
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { OrderSummary } from './OrderSummary'

describe('OrderSummary', () => {
  it('shows the items in the order against its limit', () => {
    // When the summary of an order with 3 of its 10 items renders
    render(<OrderSummary summary={summary} />)

    // Then the count is shown against the limit
    expect(screen.getByText('3 / 10 items')).toBeVisible()
  })
})
```

- Run Vitest with `environment: 'jsdom'` (or `happy-dom`) and register the `jest-dom`
  matchers (`toBeVisible`, `toHaveTextContent`, `toBeDisabled`, …) once, in the setup file,
  with `import '@testing-library/jest-dom/vitest'`.
- Turn on Vitest's `globals`. Testing Library registers its `cleanup` and React's act
  environment through the global `afterEach` and `beforeAll`; without them rendered trees leak
  into the next test and React never warns about an update outside `act`.
- **Render through the app's providers.** A component that reads a router, a query client, a
  theme or a store needs them. Give the project one `renderWithProviders` (a custom `render`
  with a `wrapper`) and use it everywhere, never a provider tree rebuilt per test. Make a fresh
  query client per test, with retries off, so a cache doesn't carry across tests.
- Test a hook through a component that uses it. Reach for `renderHook` only for a hook that
  is itself a deep module, with an interface worth specifying.

## Query priority

Find elements the way a user or assistive technology would. Prefer, in order:

1. `getByRole` with `{ name }`: buttons, headings, inputs, links, regions
2. `getByLabelText` / `getByPlaceholderText`: form fields
3. `getByText`: non-interactive content
4. `getByTestId`: last resort, only when nothing above can address the element

`getBy*` throws when absent, `queryBy*` returns `null` (use it for "is not there"), and
`findBy*` is async (use it to wait for something to appear). Scope to a region with
`within(...)` rather than reaching for test ids.

**Find a table cell through its column header, never by position.** A user reads a cell as
"this row's Total", not "the fourth cell". Find the row by its accessible name, then the cell
under the named
[`columnheader`](https://developer.mozilla.org/docs/Web/Accessibility/ARIA/Reference/Roles/columnheader_role).
Keep one helper in the test utilities. For a native `<table>`, the header's `cellIndex` names
the row's cell in document order, row headers included:

```tsx
/** The cell of [row] under the column header named [name], in a native table. */
export function cellIn(row: HTMLTableRowElement, name: string) {
  const table = row.closest('table')!
  const header = within(table).getByRole('columnheader', { name }) as HTMLTableCellElement
  return row.cells[header.cellIndex]
}

const row = screen.getByRole<HTMLTableRowElement>('row', { name: /^A-1001\b/ })
expect(cellIn(row, 'Total')).toHaveTextContent('€42.00')
```

Anchor the row's name (`/^A-1001\b/`), or `A-10010` matches too. Reordering the columns keeps the
test green, and a value under the wrong header fails it. A `role="grid"`
built from elements other than a table has no `cells`: take the header's index among the grid's
`columnheader`s and the cell at that index among the row's `gridcell`s and `rowheader`s, or its
`aria-colindex` when the grid sets one.

## Interactions

Drive interaction with `@testing-library/user-event`, not `fireEvent`. It reproduces real
user behaviour: focus, key sequences, pointer events. Call `userEvent.setup()` once per test,
before rendering, and `await` every interaction. The one exception is a test on fake timers,
below.

## Async and `act`

- Testing Library wraps `render`, `user-event` and `findBy*` in `act` already. An "update …
  was not wrapped in act(...)" warning means an update landed after the test stopped waiting:
  wait for what it renders with `findBy*` or `waitFor`, never by wrapping more code in `act`.
- `waitFor` retries one assertion until it passes. Put a single expectation in it, and no side
  effects, since it runs many times.
- **Advance fake timers inside `act`**: `act(() => vi.advanceTimersByTime(3000))`, or React has
  not committed the update when the next line asserts.
- **Under fake timers, assert synchronously**, as `findBy*`, `waitFor` and user-event hang on the
  frozen clock. Interact before faking the clock, or fire the one event with `fireEvent` inside `act`, then
  advance and assert with `getBy*` / `queryBy*`.

## Conventions

- Co-locate: `Foo.tsx` → `Foo.test.tsx` in the same directory.
- One behaviour per test, and the test name reads as a capability.
- Assert on what the user perceives: visible text, roles, accessible state.
- **For mutually exclusive states, also assert the alternatives are absent** (`queryBy*` +
  `.not.toBeInTheDocument()`). A positive-only check still passes if a regression renders two
  states at once.
- **Pin a time threshold on both sides**: at n − 1 it has not fired, at n it has. "Gave up by
  8 s" alone passes a 3 s timeout. For a timer started on mount, fake only `setTimeout` /
  `clearTimeout` before rendering and advance them by hand inside `act`, not with
  `shouldAdvanceTime`, which leaks render time into the clock and flakes under load.
- **A "did not happen" assertion is only as late as the reaction it waits for.** When a change
  defers a reaction (a timer, a debounce, an effect), every test asserting that the reaction
  did *not* happen must let it run (`vi.useFakeTimers()`, then
  `act(() => vi.runAllTimers())`) before asserting, or it passes whatever the code does. Re-audit those tests in the same change.
- **`rerender(<Foo … />)` keeps state**, since it is the same component instance. To test a
  fresh mount with other props, `unmount()` and `render` again, or put the state under test
  into the first render.
- **StrictMode runs effects twice in development.** Render under `<StrictMode>` in the shared
  wrapper, so a test catches an effect that doesn't clean up after itself.
- Fake the network at the network (MSW or the project's equivalent), never with `vi.mock` of
  the API client or `fetch`. Mock a module only for something the test can't drive, such as a
  browser API jsdom lacks.
- Never assert on CSS classes, DOM structure, component state or a hook's internals.
- After writing tests, run the suite (`pnpm test`) and only proceed when it is green.

## Lint preset

`eslint/test-rules.mjs`, spread as `...testRules()` in the ESLint config, refuses a cell read by
position, fake timers advanced outside `act`, a wait under fake timers, and a test without
described When and Then markers. Its message names the fix: fix the test, never disable the rule.
`/core:setup` copies the file in and keeps it at the release's, so never write or edit it by hand.

## Anti-patterns

| Avoid                                                   | Use instead                                  |
| ------------------------------------------------------- | -------------------------------------------- |
| `getByTestId` for something with a role or visible text | `getByRole` / `getByText`                    |
| `fireEvent.click(el)` (outside a fake-timer test)       | `await user.click(el)`                       |
| `container.querySelector(...)`                          | Testing Library queries                      |
| Wrapping code in `act` to silence a warning             | `findBy*` / `waitFor` on what it renders     |
| Asserting on classes or element structure               | Assert on visible text, roles, state         |
| Shallow rendering or Enzyme-style internals             | A full render with Testing Library           |
| Snapshot tests of rendered markup                       | Explicit behavioural assertions              |
