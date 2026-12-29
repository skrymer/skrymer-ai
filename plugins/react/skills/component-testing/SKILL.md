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
- Keep Vitest's `globals` and Testing Library's `reactStrictMode` on, in the config and the setup file.
- **Render through the app's providers.** A component that reads a router, a query client, a
  theme or a store needs them. Give the project one `renderWithProviders` (a custom `render`
  with a `wrapper`) and use it everywhere, never a provider tree rebuilt per test. Make a fresh
  query client per test, with retries off, so a cache doesn't carry across tests.
- Test a hook through a component that uses it. Reach for `renderHook` only for a hook that
  is itself a deep module, with an interface worth specifying.

## Queries

Query by role and accessible name first, and scope to a region with `within(...)`. An element
that no role, label or text can address is the one case for a test id, behind an
`eslint-disable-next-line` comment that says why.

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

Drive interaction with `@testing-library/user-event`, from one `userEvent.setup()` per test,
called before rendering. The one exception is a test on fake timers, below.

## Async and `act`

- Testing Library wraps `render`, `user-event` and `findBy*` in `act` already. An "update …
  was not wrapped in act(...)" warning means an update landed after the test stopped waiting:
  wait for what it renders with `findBy*` or `waitFor`, never by wrapping more code in `act`.
- `waitFor` retries one assertion until it passes. Put a single expectation in it, and no side
  effects, since it runs many times.
- **Advance fake timers inside `act`**: `act(() => vi.advanceTimersByTime(3000))`, or React has
  not committed the update when the next line asserts.
- **Under fake timers, assert synchronously**, as `findBy*`, `waitFor` and user-event hang on the
  frozen clock. Interact before faking the clock, or fire the one event with `fireEvent`, which
  is in `act` already, then advance and assert with `getBy*` / `queryBy*`.

## A random test for a rule over many inputs

A function with more kinds of input than its examples can cover, such as a calculation over a list, a
parser or a merge of two sets, gets one random test beside its examples, red first like any other. A form, a lookup, or a
rule with a handful of cases doesn't: its examples cover it.

- **It holds what must always be true**, taken from the acceptance criteria: the shares add up to the
  total. Never the rule's own steps written again, which agree with it when both are wrong.
- **It makes the ways the data may differ**, as the criteria and the domain name them: a zero, equal
  rows, one row alone, a row out of order. A case found later is added to what it makes, and as an example of its own.
- **The seed and the number of runs are fixed**, and the number is small enough for the mutation sweep, which runs the suite once a mutant:
  200 of a pure function. It uses [fast-check](https://fast-check.dev), a dev dependency, since `Math.random()` takes no
  seed. Await `fc.assert`: it returns a promise, and without the `await` a broken rule leaves the test green. A failure prints a
  small input that breaks the rule.

```ts
import * as fc from 'fast-check'

it('splits any total into shares that add up to it, each within a cent of its exact part', async () => {
  // Given any total, and one to six weights, some of them zero or equal, not all zero
  const totals = fc.nat({ max: 100_000 })
  const weights = fc.array(fc.nat({ max: 4 }), { minLength: 1, maxLength: 6 }).filter((all) => sum(all) > 0)

  // When each total is split by its weights
  const splits = fc.property(totals, weights, (total, all) => {
    const shares = split(total, all)

    // Then no cent is lost or made, and no share is a cent or more off
    expect(sum(shares)).toBe(total)
    shares.forEach((share, i) => expect(Math.abs(share - (total * all[i]) / sum(all))).toBeLessThan(1))
  })
  await fc.assert(splits, { seed: 42, numRuns: 200 })
})
```

## Conventions

- A test sits beside what it tests: `Foo.test.tsx` next to `Foo.tsx`.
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
- Fake the network at the network (MSW or the project's equivalent), never with `vi.mock` of
  the API client or `fetch`. Mock a module only for something the test can't drive.
- **A shim for a browser API jsdom lacks is a fake the test drives, never a constant.** A
  `matchMedia` that always answers `matches: false` and never fires `change` hides every branch
  behind it: delete the branch and the suite stays green. Give the fake a settable `matches`, a
  `change` event the test fires inside `act`, and a reset after each test. Test each branch it gates
  both ways, and the change from one to the other while mounted. Replace a constant shim the setup
  file already has.
- Never assert on CSS classes, DOM structure, component state or a hook's internals, and render in
  full, never shallowly.
- After writing tests, run the suite (`pnpm test`) and only proceed when it is green.

## Lint preset

`eslint/test-rules.mjs`, spread as `...testRules({ testingLibrary, vitest, playwright })` in the
ESLint config, holds the finished test to this skill: how it queries, interacts, waits and
asserts, its markers, and where it sits. The options are the ESLint plugins it takes rules from,
imported in the config from `eslint-plugin-testing-library`, `@vitest/eslint-plugin` and
`eslint-plugin-playwright`; one left out only turns its rules off, and `setup --check` names it.
In a project that has
`renderWithProviders`, pass `providers: true` too, and it refuses a plain `render` too.
Fix the test, never disable a rule to get past it. `/core:setup` copies the file in
and keeps it at the release's, so never write or edit it by hand. `setup --check` names a Vitest
config without `globals` and tests without StrictMode.
