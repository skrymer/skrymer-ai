---
name: frontend-dev
description: The build-and-test playbook for a React frontend (Vite or similar, TypeScript). Use when building or changing ANY React functionality (a page, component, hook, util, or its tests). Sets the architecture rules, the styling rule, the test layers, the commands, the ESLint refactor moves and the known gotchas, and routes to `react:component-testing`, `core:tdd` and the feature-sign-off skill for detail.
---

# Frontend dev (React)

The playbook for any change under a `react` stack root. Read it first, build test-first, and
hand off to `feature-sign-off` at the end. It **links** the project's canonical docs
(`CONTEXT.md`, `docs/adr/`, a design doc if the project keeps one) and does not restate
them. A project's own domain rules live in its project skills, which the project config can
require alongside this one.

Paths here are a Vite app's, under `src/`. In a Next.js, Remix or Expo app read them from its
top-level folders instead (`app/`, `components/`, `hooks/`, `lib/`, `utils/`); the gates cover
both. The gates leave the generated API client, `src/api/generated`, alone. Any other generated
file goes in the project config's `tdd.ignore`.

## Architecture rules

The project's architecture ADR names the variant it chose for this stack under *Chosen variants*.
The react pack declares one, `feature-folders`, whose layout and dependency rules are in
[references/architectures/feature-folders.md](references/architectures/feature-folders.md). The ADR
is the project's to change, and wins where the two differ. The rules below hold within that layout.

- **The architecture check enforces the layout.** Setup writes the variant's starter
  dependency-cruiser config,
  [feature-folders.dependency-cruiser.mjs](references/architectures/feature-folders.dependency-cruiser.mjs),
  into the root as `.dependency-cruiser.mjs`, and `check` runs it. Each failure says what is forbidden and
  what to do instead. Fix it in the code, or amend the architecture ADR and the config
  together. Never weaken a rule, narrow its scope or delete it to make a change pass. `fetch`
  is a global, not an import, so the check can't see a component calling it: the design
  reviewer judges that one.

- **Present, don't compute.** Every derived number and domain verdict comes from the
  backend API. Never re-derive a domain rule in a component. Pure presentation helpers live in
  `src/utils/`, and components render the values the API sends.
- **Hooks own a concern.** Group each stateful concern into a named `useXxx()` in the same
  file as the component that uses it. Move it to `src/hooks/` only when a second consumer
  needs it. Cross-cutting mutation boilerplate (pending state, error feedback, retry) lives in
  one shared hook, never copied per call site.
- **Derive, don't sync.** A value computable from props or state is computed during render,
  never copied into state and kept in step by an effect. An effect is for synchronising with
  something outside React (a subscription, the DOM, a timer), and it cleans up after itself.
- **Server state lives in the data layer.** Fetch through the project's query library (or its
  equivalent), not `useEffect` + `useState`. It owns caching, dedupe, retries and staleness.
- **Forms validate with a schema.** Every form takes a schema (Zod or similar). It is the
  single source of truth for required fields, ranges and messages, and its inferred type
  drives the form state.
- **Errors persist and offer a retry; success is quiet.** A failed mutation surfaces an error
  the user can act on, centralised in the mutation hook, rather than a toast that fades before
  it is read. A render error is caught by an error boundary at the route, not left to blank the
  page.
- **Style by token name.** Type, shape, spacing and colour come from the app's named tokens in
  its theme, never a stock size, weight or palette class or a restated value. A token the theme
  lacks is defined there first. See [Styling](#styling-the-apps-own-tokens-by-name).
- **Call the API through the client generated from its OpenAPI document.** Hey API generates
  the client and TanStack Query's options from the backend's committed `openapi.json` into
  `src/api/generated` ([references/openapi-client.md](references/openapi-client.md)). Fetch with
  `useQuery(getThingOptions({ path: { id } }))`, change with `useMutation(createThingMutation())`,
  and refresh with `invalidateQueries({ queryKey: getThingsQueryKey() })`. Never hand-write a
  `fetch`, a response type or a query key: the generated key is an object, so `["things"]` matches
  nothing. The tests' setup file points the client's relative URLs at jsdom's page,
  `client.setConfig({ baseUrl: location.origin })`, or Node's `fetch` fails every request. After
  the document changes, run `pnpm generate:api` and commit the client with the code using it.
  Never edit the generated files.
- **Tests answer through the MSW handlers generated from the same document.** Hey API's `"msw"`
  plugin writes `msw.gen.ts` in `src/api/generated`: a config without it gets it, then
  `pnpm generate:api`. It has a `handle<Operation>` per endpoint, its body typed by the document: the
  baseline and each test's `server.use` override call them, `handleThings({ body: [] })` for an
  empty list, and a resolver for an error, `handleThings(() => problem(503, "Down"))` through one
  named helper, as no type checks an error's body. A mutation's resolver answers its success, a
  bodiless 204 included (a handler given no body answers 501), only for the right `params` or
  body, and `problem(400, …)` otherwise. Never mock `fetch`, nor write a handler with msw's `http`,
  whose response is checked against nothing, but for the baseline's terminal catch-all and APIs
  outside the document. An unhandled request fails (`onUnhandledFrame: "error"`, msw 3's name; it
  ignores `onUnhandledRequest`).
- **The client owns "today".** An endpoint that resolves a calendar day takes the user's local
  date from the client. The server's zone is not the user's.
- **Doc comments are brief, present-tense and non-obvious**, and never a changelog. A JSDoc
  earns its place by saying what the signature doesn't: a rule a reader would get wrong, a
  constraint, a unit. No caller inventory either: say *why* a helper is shared, and leave
  *who* to `git grep`.

## Styling: the app's own tokens, by name

An app defines its own styling, and its tokens live in its theme: the stylesheet Tailwind reads
(the `tailwind.css` that `components.json` names, `src/index.css` in a Vite app), or without
Tailwind its custom properties under `:root` ([what it holds](references/theme-tokens.md#what-the-theme-holds)). Read the theme before styling a feature. Where the project keeps a design doc, it is
authoritative and the theme mirrors it: read its type scale, shape and colour sections, and its
rendered style guide page if it has one. The values live in the theme and the doc only. This
skill names the rule and never copies them.

- **Type**: the app's own `--text-*` steps, named for their role (`text-title`, `text-body`),
  never a stock size or weight class (`text-sm`, `text-2xl`, `font-bold`) or a literal
  `font-size`. A step can carry its own `--line-height` and `--font-weight`; a weight used on
  its own is a `--font-weight-*` token.
- **Shape**: the radius steps the theme defines (shadcn derives `--radius-sm` to
  `--radius-4xl` from `--radius`), never a stock step it leaves at Tailwind's value
  (`rounded-xs`) or an arbitrary radius. `rounded-full` and `rounded-none` are shapes, not
  steps, and stay.
- **Spacing**: multiples of the theme's one `--spacing` unit (`gap-4`, `p-6`), which change
  together when the unit does. Never an arbitrary length.
- **Colour**: shadcn's semantic colours (`bg-card`, `text-muted-foreground`, `bg-primary
  text-primary-foreground`, `text-destructive`), or the design system's colour roles. Never hex,
  a stock palette colour (`text-gray-500`), `white` or `black` (`text-white` on a primary
  surface is `text-primary-foreground`), or colour as the only signal. `bg-transparent` and
  `currentColor` (`text-current`, `fill-current`) name no colour, and stay.
- **No arbitrary values.** A class like `text-[15px]`, `rounded-[6px]` or `bg-[#1f2328]`
  restates a value the theme should name.

**A value the theme lacks becomes the app's token first.** Add it to the theme before its first
use, each step named for its role, then use it. A literal value goes in `@theme`. A token that
points at another variable goes in `@theme inline`. A new colour is defined under `:root` and
`.dark` and mapped in `@theme inline` (`--color-warning: var(--warning)`). With a design doc, the
value comes from it, and a step the doc lacks is added there in the same change. Without one,
choose the values and carry on. Don't stall asking for a doc, and don't fall back to a stock
class or a raw value in the meantime.

- **Name a weight apart from the font families**: `--font-weight-strong`, or the weight on the
  `--text-*` step, never `--font-weight-heading` (`font-heading` is the family).
- **Register each new type and weight token with the class merger** (`cn`) in the same change.

Snippets, and why `cn` misreads a new token:
[references/theme-tokens.md](references/theme-tokens.md).

Where the project has guard tests for its tokens, a red guard means the change broke the
rule. Go back to the token; don't loosen the guard.

On shadcn/ui (a `components.json` in the root), the `shadcn` skill owns component choice,
composition and the CLI, and the components it copies into `components/ui/` stay as shadcn
wrote them. `/core:setup` installs it from upstream. Its semantic colours are the colour roles
above.

## Test strategy: layers, test-first

| Layer                       | Tool · env                                         | Where                   | Skill                     |
| --------------------------- | -------------------------------------------------- | ----------------------- | ------------------------- |
| Pure presentation helpers   | Vitest · plain                                     | `src/utils/*.test.ts`   | `core:tdd`                |
| Components, hooks and pages | Vitest · jsdom + Testing Library                   | co-located `*.test.tsx` | `react:component-testing` |
| Rendered behaviour (mocked) | Playwright · desktop and mobile, the API mocked    | `e2e/*.spec.ts`         | `web-e2e:e2e-testing`     |
| Real-stack behaviour        | Playwright against the real backend (`stack`)      | `e2e/stack/`            | `web-e2e:e2e-testing`     |

Every layer is part of every web app. The e2e layers are not optional (ADR 0016): an acceptance
criterion is done once a spec drives it and the sign-off's verify has walked it in a browser.

- **Mock the API once.** The mocked layers share one typed handler set (MSW or similar): a
  baseline, overridden per test, with no assertions on the requests themselves. Assert what
  the user sees.
- One test at a time, RED first (`core:tdd`). A **deep module**, an interface worth
  specifying, gets its own test; thin glue is covered by the integrated or smoke test. An
  export from `src/utils/` that a second file calls gets its own test **in the cycle that
  exports it**. Added later, it passes on write, and its RED has to be shown on a mutant
  copy.
- **Changing what a shared formatter outputs moves tests in every layer.** Before the source
  edit, `git grep` the old wording's *pattern* across `src/`, `e2e/` and any aria snapshot
  baselines, and put every hit's new expectation into the RED. Once the source is green, the
  TDD gate refuses reverting it to show a missed test failing.
- Commands, run in the stack root: `pnpm test` (Vitest), `pnpm build` (the type check and the
  bundle), `pnpm lint`, and the e2e and smoke scripts, or the project's equivalents in
  `package.json`.

## Running it and reading its health

Setup wrote the root's `Dockerfile` and `nginx.conf`, and the repo's compose files,
`compose.yaml`, `compose.override.yaml` and `compose.prod.yaml`. Run the app with them; never
write a second compose file, Dockerfile or server config. They are the project's to edit.

- **Locally**, `docker compose up --build` at the repo's top builds the app and serves it from
  nginx on its published `127.0.0.1` port, beside the backend and the services it needs. nginx
  answers a client-side route with `index.html`, and, when the repo has a backend, proxies
  `/api/` to it, so the browser talks to one origin. With the backend elsewhere, `/api/` falls
  back to `index.html` too: add its proxy to `nginx.conf`. For a fast loop, run the dev server (`pnpm dev`, or the root's
  package manager's) against the backend that compose or `bootRun` runs; it reaches `/api/`
  through a proxy in its own config (Vite's `server.proxy`), never through CORS.
- **In production**, `docker compose -f compose.yaml -f compose.prod.yaml up -d` on the host,
  with each `<NAME>_IMAGE` and secret in the environment or an `--env-file`. The frontend's port
  is published, and the backend it proxies to isn't.
- **When it is unhealthy**, `docker compose ps` shows each service's health (the frontend's
  check fetches `/`), and `docker compose logs <service>` why. A `502` on `/api/` means nginx
  reached no backend: check the backend's health next. A blank page on a deep link usually means
  relative asset URLs (Vite's `base: './'`) resolving under the route: keep `base` at `/`. The backend's metrics are on Grafana's *JVM and HTTP*
  dashboard at `127.0.0.1:3000` locally.

## Gotchas

- **The formatter rewrites between Edits.** `core` runs this pack's Prettier and
  `eslint --fix` after every Write or Edit under the root, so a `let` whose reassignment lands
  in a *later* Edit becomes `const` first (`prefer-const`), and an import used only by a
  later Edit can be dropped. Write a `let` and its reassignment, or an import and its first
  use, in one Edit.
- **jsdom lays nothing out and computes no stylesheet.** An opacity, a size, a scroll position
  or a reveal delay is measured in the mocked e2e, not in Vitest. Pin a colour only where a
  criterion, domain rule or design doc gives it meaning: the variant or token the element takes
  in a component test, and a computed colour in e2e only where nothing else can be read, polled
  with `expect.poll`, since a colour transition reads in-between right after a click.
- **Measure layout only for a layout criterion, and as a relation.** When a criterion is about
  layout (stays on screen, never covers the list, sits beside the form), assert the relation the
  user would see: `toBeInViewport({ ratio: 1 })` for wholly on screen (with no ratio, a sliver
  in view passes), or two `boundingBox()` results compared (one ends before
  the other begins) with at least 1px of tolerance, since boxes are fractional and round
  differently by browser and device pixel ratio. Never assert a design's pixel value
  (`width` 240) or a computed size through `toHaveCSS`: it flakes on sub-pixel rounding and
  passes the overlap it was meant to catch. Without a layout criterion, measure nothing
  ([`toBeInViewport`](https://playwright.dev/docs/api/class-locatorassertions#locator-assertions-to-be-in-viewport),
  [test user-visible behaviour](https://playwright.dev/docs/best-practices#test-user-visible-behavior)).
- **`react-hooks/exhaustive-deps` is a correctness rule.** Never silence it; derive the value,
  move the function inside the effect, or use an event handler.
- **Key by the item's identity**, never an index or a value that changes every render.
- **A stale closure reads old state.** Use the functional updater or a ref.
- **An object or function created in render is new every render.** Hoist, derive, or memoise it
  where a profile shows it matters.
- **Attributes on a custom component go nowhere unless it forwards them.** Read the source of a
  library piece the app has not used before adopting it; assert accessible names, not attributes.
- **Keyboard and focus bugs inside a headless UI library may need Playwright.** A handler that
  awaits a microtask before checking `defaultPrevented` passes in jsdom: reproduce it in `e2e/`.
- **Prove a client sends its *local* day in the mocked e2e**, in a fixed non-UTC zone, with the
  clock started where the local and UTC days differ.
- **A failed refetch can drop what the screen showed.** Keep the last good value where it
  matters.
- **Extract Component moves a lifetime, not just code.** Compare the moved state, parent
  and child, before and after.
- **A fix that holds a control on another read creates a new stall.** Give that read a timeout
  that releases the control.
- **Per-project aria snapshots**: regenerate after an intended markup change, `git diff` the
  baselines, and open each with `- /children: deep-equal`.

Why, with examples: [references/gotchas.md](references/gotchas.md).

## Refactor step: the lint names the smell

When the project's ESLint config fails the build on size and complexity in `src/` (tests
exempt), each hit is a smell. Fix it with the catalog move that `core:tdd`'s refactoring guide
names for that smell, chosen to make the code read better. Never fix it by shaving lines or
with an `eslint-disable`. The commit names the move.

- **Large Class → Extract Component**, never a single-consumer hook moved to `src/hooks/`.
- **Long Function → Extract Function**; a hook splits by concern.
- **Long Parameter List on a component**: split it, or pass children, before grouping props.
- **A dialog owns the mutation it issues.** A page running its dialogs' mutations is Feature Envy,
  a callback only passed on is a Middle Man: move the work where it is used, or use context for
  what truly is shared.

The rule-to-smell table and the moves: [references/refactor-moves.md](references/refactor-moves.md).

## Exit

When the change works and is tested, run **`feature-sign-off`** before committing. Its
mutation gate is **`core:mutation-test`**, which scopes StrykerJS to the files the change touched,
and every survivor gets a verdict. Stryker's config contract and blind spots are in
[references/stryker.md](references/stryker.md). A slice that also moved the backend runs the backend
pack's half of that gate in the same pass.
