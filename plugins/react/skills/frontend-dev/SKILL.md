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
(the `tailwind.css` that `components.json` names, `src/index.css` in a Vite app). On shadcn/ui
that is shadcn's colour variables under `:root` and `.dark`, exposed to Tailwind in `@theme
inline` ([shadcn: theming](https://ui.shadcn.com/docs/theming)), and Tailwind v4's theme
variables in `@theme`, each of which makes a utility: `--text-*`, `--font-weight-*`,
`--radius-*`, `--spacing` ([Tailwind: theme variables](https://tailwindcss.com/docs/theme)).
Without Tailwind, the theme is the stylesheet's custom properties under `:root`, used through
`var(--…)`. Read the theme before styling a feature. Where the project keeps a design doc, it is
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

**A value the theme lacks becomes the app's token first.** A fresh shadcn scaffold has colours
and a radius but no type scale of its own. When the UI needs one, or any step the theme lacks,
add it to the theme before its first use, each step named for its role, then use it. The
snippet shows the shape only: the values are the app's to choose, from its design doc or for
its screens, never these placeholders.

```css
@theme {
  --text-title: <size>;
  --text-title--line-height: <line-height>;
  --text-title--font-weight: <weight>;
  --font-weight-strong: <weight>;
}
```

A literal value goes in `@theme`. A token that points at another variable goes in `@theme
inline`. A new colour is defined under `:root` and `.dark` and mapped in `@theme inline`
(`--color-warning: var(--warning)`). With a design doc, the value comes from it, and a step the
doc lacks is added there in the same change. Without one, choose the values and carry on. Don't
stall asking for a doc, and don't fall back to a stock class or a raw value in the meantime.

Name a weight apart from the font families. `font-*` makes both family and weight utilities,
and the family wins. shadcn's preset defines `--font-heading` and `--font-sans`, so
`font-heading` sets the family and a `--font-weight-heading` is never applied. Name it
`--font-weight-strong`, or put the weight on the `--text-*` step.

**Register each new type and weight token with the class merger** in the same change.
shadcn's `cn` (`src/lib/utils.ts`) merges with tailwind-merge's rules, which read an unknown
`text-title` as a text colour and an unknown `font-strong` as a family. So
`cn('text-primary-foreground', 'text-title')` drops the colour, and `font-strong` drops
`font-sans` while keeping `font-medium` beside it. Extend the merger with the app's tokens
([cn: custom themes](https://github.com/shadcn-ui/cn#custom-themes)):

```ts
import { createCn } from "cn/config"

export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [{ text: ["title", "body"] }],
      "font-weight": [{ font: ["strong"] }],
    },
  },
})
```

On tailwind-merge itself, the same `extend` goes to `extendTailwindMerge`. The radius steps
shadcn derives (`rounded-sm` to `rounded-4xl`) and a new colour (`bg-warning`) already merge
right, so they need no entry.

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
| Rendered behaviour (mocked) | Playwright · desktop and mobile, the API mocked    | `e2e/*.spec.ts`         | `web-e2e:playwright-best-practices` |
| Real-stack behaviour        | Playwright smokes against the real backend         | `e2e/smoke/`            | `web-e2e:playwright-best-practices` |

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
- **`react-hooks/exhaustive-deps` is a correctness rule, not a style one.** Never silence it.
  A dependency you don't want is a sign the effect does too much: derive the value, move the
  function inside the effect, or reach for an event handler instead.
- **A `key` resets a subtree.** A `key` built from an index re-uses the wrong row's state on
  reorder, and a `key` that changes every render remounts the subtree and loses focus and
  input. Key by the item's identity.
- **A stale closure reads old state.** A callback created in one render sees that render's
  state, so a timer or a subscription set up once reads its first value forever. Use the
  functional updater (`setCount((c) => c + 1)`) or a ref for the latest value.
- **An object or function created in render is new every render.** Passed into a dependency
  list it re-runs the effect each render, and passed to a memoised child it defeats the memo.
  Hoist it, derive it, or memoise it where a profile shows it matters, not by reflex.
- **Attributes on a custom component go nowhere unless it forwards them.** An `aria-label` on
  a component that doesn't spread its props onto the element is inert. Before adopting a
  component library piece the app has not used, read its source for the roles and aria
  attributes it sets, and assert names with `toHaveAccessibleName` or an aria snapshot, never
  the attribute.
- **jsdom lays nothing out and computes no stylesheet.** A colour, an opacity, a size, a
  scroll position or a reveal delay is measured in the mocked e2e, not in Vitest. Poll colours
  (`expect.poll`), since a control with a colour transition reads an in-between value right
  after a click. Pin a colour only when an acceptance criterion, a domain rule or the design doc
  gives it meaning, and then pin the distinction, the variant or token the element takes, in a
  component test where it can be read, and a computed colour only where it can't. A styling-only
  mutation survivor that nothing gives meaning is presentation only, and gets no test.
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
- **Keyboard and focus bugs inside a headless UI library may need Playwright.** A handler that
  awaits a microtask before checking `event.defaultPrevented` behaves differently in a browser
  than in jsdom, so a component test can pass code a browser breaks. Reproduce it in `e2e/`.
- **Proving a client sends its *local* day belongs in the mocked e2e.** Vitest runs in the
  host's zone and CI in UTC, so an assertion there passes code that sends the UTC date. Run
  the mocked browser in a fixed non-UTC zone, start the clock where the two days differ, and
  assert the product on screen.
- **A failed refetch can drop what the screen showed.** Check what the data layer hands back
  on error, and keep the last good value where losing it costs something.
- **Extract Component moves a lifetime, not just code.** State the moved code owns now lives
  and dies with the child's conditional render or `key`. Compare each piece against the parent
  before and after.
- **A fix that holds a control on another read creates a new stall.** Give that read a timeout
  and treat a timeout as a failed read that releases the control.
- **Per-project aria snapshots** (desktop and mobile): after an intended markup change,
  regenerate them and `git diff` the baselines to confirm only the intended tree moved.
  `toMatchAriaSnapshot` is a partial match, so open each baseline with
  `- /children: deep-equal` to say what is absent.

## Refactor step: the lint names the smell

When the project's ESLint config fails the build on size and complexity in `src/` (tests
exempt), each hit is a smell. Fix it with the catalog move that `core:tdd`'s refactoring guide
names for that smell, chosen to make the code read better. Never fix it by shaving lines or
with an `eslint-disable`. The commit names the move.

| Rule | Smell |
| --- | --- |
| `max-lines-per-function` | Long Function |
| `sonarjs/cognitive-complexity`, `max-depth`, `max-nested-callbacks`, `no-nested-ternary` | Nested conditionals |
| `max-params`, `react/jsx-max-depth` | Long Parameter List, deep nesting |
| `max-lines` | Large Class |
| `no-else-return`, `no-lonely-if`, `sonarjs/no-collapsible-if`, `sonarjs/prefer-single-boolean-return` | Nested conditionals (small) |
| `no-param-reassign` | Mutable Data |
| `no-useless-return`, `react/no-unused-prop-types`, `@typescript-eslint/no-unused-vars` | Dead Code |

How the moves land in React:

- **Large Class → Extract Component**, never a single-consumer hook moved to `src/hooks/` to
  save lines. Each hook goes with the one child that uses it and stays beside it.
- **Long Function → Extract Function.** A long component becomes smaller components and
  hooks, and a pure step becomes a module-level function. A hook's inner functions count
  toward its length, so a hook splits by concern.
- **Long Parameter List on a component** is a prop list that mixes concerns. Split the
  component, or pass children, before grouping props into an object.
- **A dialog owns the mutation it issues.** A page running every mutation for its dialogs is
  Feature Envy, and a callback threaded down through components that only pass it on is a
  Middle Man; move the work to where it is used, or use context for what truly is shared.

## Exit

When the change works and is tested, run **`feature-sign-off`** before committing. Its
mutation gate is **`core:mutation-test`**, which scopes StrykerJS to the files the change touched,
and every survivor gets a verdict. Stryker's config contract and blind spots are in
[references/stryker.md](references/stryker.md). A slice that also moved the backend runs the backend
pack's half of that gate in the same pass.
