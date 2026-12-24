---
name: e2e-testing
description: The project's way of writing Playwright end-to-end tests, and the one to follow over general Playwright knowledge. Use when writing, editing, reviewing or fixing a Playwright spec, fixture, page object or setup under e2e/ (a flaky or timing-out spec, fixed waits, CSS selectors); when deciding what an e2e spec covers that component tests don't; when a spec would assert a colour, a class, a size or a position; when a spec against the real backend needs data seeded and cleaned up; or for any other Playwright test question (auth, Electron apps, browser extensions, visual regression, performance budgets, CI), whose mechanics it links in the vendored Playwright reference. Covers one journey per acceptance criterion, role and name locators, web-first assertions, styling and layout only where a criterion gives them meaning, MSW for the app's API, and seeding through the public API. Not for Vitest component tests, Selenium or WebDriver suites, or backend integration tests.
---

# E2E testing

Playwright specs for a web app: the mocked layer (`e2e/*.spec.ts`, the app's API answered by
MSW) and the real-stack layer (the scaffold's `stack` project, `e2e/stack/`, which drives the
real backend). Every web app has both, and an acceptance criterion is done once a spec drives
it and the sign-off's verify has walked it (skrymer-ai ADR 0016). The ADRs cited here are the
workflow's own, not the project's. This playbook holds the workflow's rules. For the mechanics (fixtures,
auth, projects, CI, debugging, browser APIs), read the vendored reference, starting at its
[activity guide](../playwright-best-practices/SKILL.md). Where the two differ, this playbook
wins.

## Guiding principle

> Automated tests should verify that the application code works for the end users, and avoid
> relying on implementation details such as things which users will not typically use, see,
> or even know about such as the name of a function, whether something is an array, or the
> CSS class of some element.
> — [Playwright best practices](https://playwright.dev/docs/best-practices), *Test user-visible behavior*

A spec asserts what the user sees and does. It survives any refactor or restyle that leaves
the user's outcome alone.

## One journey per criterion

- **Component tests own the states; the e2e spec owns the journey:** when component tests already
  pin a criterion's states, its spec drives one journey through the real routing and wiring to the
  outcome the user sees, and never repeats them.
- **Within the e2e layers, states go to the mocked specs, never the stack.** An error, empty or
  edge state that needs a browser is cheap and deterministic in a mocked spec, answered by an
  MSW override; the stack specs drive happy paths and smoke tests. That is the split the
  scaffold's Playwright config describes, and it never brings back a state a component test
  already pins.
- **An e2e spec adds what jsdom can't show:** navigation between routes, a request and its
  answer reaching the screen, focus and keyboard behaviour in a real browser, the mobile
  viewport. A state the component test can't reach (one needing real layout or a real
  browser) gets its own spec.
- **A higher-level failure with no lower-level red means a missing lower-level test.** Write
  that test, rather than another e2e case for the same state.

## Locate and assert like a user

- **Locate and wait as lint holds you to.** Given `playwright`, the React test lint preset refuses
  CSS and XPath locators, test ids, fixed waits and assertions that don't retry. An element with
  no role, label or text a user could find is the one case for a `data-testid`, behind a disable
  comment that says why.
- **Wording is pinned where it is owned.** Find an element by its text where that is how a
  user finds it, but assert a full user-facing message only where the criterion is about the
  message.

## Styling and layout only where they carry meaning

- **No `toHaveCSS` or `toHaveClass`** unless an acceptance criterion, a domain rule or the design
  doc gives that style a meaning, and then the spec pins the meaning (what a badge says, the ARIA
  state it exposes), never the value. A meaning carried by colour alone is an accessibility gap to
  raise ([WCAG 1.4.1 Use of Color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)).
- **Layout is asserted as a relation, with tolerance,** and only for a layout criterion:
  inside the viewport (`toBeInViewport()`), not overlapping, aligned or ordered. Compare
  `boundingBox()` values with at least 1px of tolerance. Never assert an element's width or
  position against a design's pixel value: sub-pixel rounding flakes it, and the regression
  it targets moves other numbers.
- **A layout criterion on a list is tested with enough rows to scroll:** the scrollbar takes
  width from the content, and a layout that fits a short list can break on a long one. Override
  the handler with more rows than fit the viewport, and assert first that the page or the list
  scrolls (`scrollHeight` above `clientHeight`). The scaffold's Playwright config shows Chromium's
  scrollbars, which a headless one otherwise hides. Never count on 15px: macOS can lay its
  scrollbars over the page, where they take no width.
- **A look no criterion names is reviewed, not tested.** Visual regression
  (`toHaveScreenshot`) is opt-in for a project that commits baselines, never added to cover a
  mutation survivor.

## The app's API is mocked with MSW

The app's own API is mocked with the shared MSW handlers, not `page.route`, as the
`web-e2e:msw` skill describes, and the pack's lint preset refuses `page.route` on it.
`page.route` stays right for third-party hosts such as a CDN or analytics. A state a mocked
spec does cover answers through the MSW handlers' per-test overrides.

## Real-stack specs seed through the public API

A spec that drives the real backend, such as one in the scaffold's `stack` project, creates the
data it needs through the app's public API, in Playwright fixtures (skrymer-ai ADR 0045). Where the
vendored reference's `core/test-data.md`, `core/fixtures-hooks.md` or
`core/projects-dependencies.md` say otherwise, this section wins.

- **Seed through the public API, in fixtures, with the `request` fixture.** A fixture sets the
  precondition up before `use()` and runs only for a test that asks for it
  ([Fixtures](https://playwright.dev/docs/test-fixtures)), and `request` shares the project's
  `baseURL` and shows each call in the trace ([API testing](https://playwright.dev/docs/api-testing),
  *Establishing preconditions*). Type each body and answer with the client's generated types
  (`types.gen.ts`, skrymer-ai ADR 0040), and build bodies with the same domain-named factories the MSW
  handlers use, so a contract change breaks the seed at compile time.
- **An owner per worker, keys per test.** A worker-scoped fixture creates one owner (a user or
  tenant) keyed by `workerInfo.parallelIndex`, not `workerIndex`: a restarted worker keeps it ([Parallelism](https://playwright.dev/docs/test-parallel),
  *Isolate test data between parallel workers*). Each test's rows take keys unique to it, from
  `testInfo.testId`, `testInfo.retry` and a counter, since a retry runs in a fresh worker whose
  counter starts again, and assertions name the test's own rows, never a count of the table.
- **A disposable database, no teardown by default.** The run starts on a fresh database (the
  scaffold's `stack` setup project, `verify.mjs stack up --disposable-db`, or compose with its
  volumes removed), so leftover rows harm nothing and no fixture deletes after `use()`. Only a
  fixture whose rows would change other tests' results, such as a global setting, restores
  them after `use()`.
- **Never go behind the API**: no test-only endpoint, no database write from a spec or
  `globalSetup`, no transaction-rollback fixture, which a real server can't see. In a React root,
  the test lint preset refuses a test-only endpoint, a database client, and random or clock-made data under `e2e/`. Seed through the UI only when the setup is the acceptance
  criterion. A precondition the public API can't reach is tested at the backend layer instead.
- **The stack runs where it is worth its cost.** The scaffold's `stack` projects need Docker
  and rebuild the images, so its config adds them only in CI, in the sign-off
  (`SKRYMER_AI_SIGN_OFF`) and through `pnpm test:e2e:stack` (`STACK=1`); any other
  `playwright test`, such as a TDD run, runs the mocked specs alone.

## Checklist

- [ ] One journey per criterion; no state a component test already pins is repeated.
- [ ] No `toHaveCSS`, `toHaveClass` or pixel value unless a criterion or the design doc gives
      it meaning, and then the meaning is pinned, layout with tolerance, a list's with enough
      rows to scroll.
- [ ] The app's API answers through MSW; real-stack data comes through the public API.
- [ ] Given, When and Then markers each carry a one-line description (`core:tdd`).
