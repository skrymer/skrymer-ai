```

░█▀█░█░░░█▀█░█░█░█░█░█▀▄░▀█▀░█▀▀░█░█░▀█▀░░░█▀▄░█▀▀░█▀▀░▀█▀░░░█▀█░█▀▄░█▀█░█▀▀░▀█▀░▀█▀░█▀▀░█▀▀░█▀▀░
░█▀▀░█░░░█▀█░░█░░█▄█░█▀▄░░█░░█░█░█▀█░░█░░░░█▀▄░█▀▀░▀▀█░░█░░░░█▀▀░█▀▄░█▀█░█░░░░█░░░█░░█░░░█▀▀░▀▀█░
░▀░░░▀▀▀░▀░▀░░▀░░▀░▀░▀░▀░▀▀▀░▀▀▀░▀░▀░░▀░░░░▀▀░░▀▀▀░▀▀▀░░▀░░░░▀░░░▀░▀░▀░▀░▀▀▀░░▀░░▀▀▀░▀▀▀░▀▀▀░▀▀▀░
```
<img src="https://currents.dev/favicon-96x96.png" width="24" height="24" align="left" />by [currents.dev](https://currents.dev?utm_source=ai-skill) - The all-in-one Dashboard for Playwright Testing.

# Playwright Best Practices Skill

> **skrymer-ai:** the app's own API is mocked with the shared MSW handlers, not `page.route`, as the `web-e2e:msw` skill describes. Where this skill reaches for `page.route` on the app's API, `web-e2e:msw` takes precedence, and the pack's lint preset refuses it. `page.route` stays right for third-party hosts such as a CDN or analytics.
>
> **skrymer-ai, real-stack data:** a spec that drives the real backend, such as one in the scaffold's `stack` project, creates the data it needs through the app's public API, in Playwright fixtures (skrymer-ai ADR 0045). Where this skill's `core/test-data.md`, `core/fixtures-hooks.md` or `core/projects-dependencies.md` say otherwise, this note takes precedence:
>
> - **Seed through the public API, in fixtures, with the `request` fixture.** A fixture sets the precondition up before `use()` and runs only for a test that asks for it ([Fixtures](https://playwright.dev/docs/test-fixtures)), and `request` shares the project's `baseURL` and shows each call in the trace ([API testing](https://playwright.dev/docs/api-testing), *Establishing preconditions*). Type each body and answer with the client's generated types (`types.gen.ts`, ADR 0040), and build bodies with the same domain-named factories the MSW handlers use, so a contract change breaks the seed at compile time.
> - **An owner per worker, keys per test.** A worker-scoped fixture creates one owner (a user or tenant) keyed by `workerInfo.parallelIndex`, not `workerIndex`: a restarted worker keeps its `parallelIndex` and gets a new `workerIndex` ([Parallelism](https://playwright.dev/docs/test-parallel), *Isolate test data between parallel workers*). Each test's rows take keys unique to it, from `testInfo.testId`, `testInfo.retry` and a counter, since a retry runs in a fresh worker whose counter starts again, and assertions name the test's own rows, never a count of the table.
> - **A disposable database, no teardown by default.** The run starts on a fresh database (the scaffold's `stack` setup project, `verify.mjs stack up --disposable-db`, or compose with its volumes removed), so leftover rows harm nothing and no fixture deletes after `use()`. Only a fixture whose rows would change other tests' results, such as a global setting, restores them after `use()`.
> - **Never** a test-only `/api/test/*` endpoint, a direct database write from the spec (a SQL or ORM client, `globalSetup` seeding the database), or a transaction-rollback fixture, which a real server can't see. Seed through the UI only when the setup is the acceptance criterion. A precondition the public API can't reach is tested at the backend layer instead.
> - **The stack runs where it is worth its cost.** The scaffold's `stack` projects need Docker and rebuild the images, so its config adds them only in CI, in the sign-off (`SKRYMER_AI_SIGN_OFF`) and through `pnpm test:e2e:stack` (`STACK=1`); any other `playwright test`, such as a TDD run, runs the mocked specs alone.
> - **The mocked specs stay as they are:** error, empty and edge states answer through the MSW handlers.

A skill that gives the AI specialized guidance for writing, debugging, and maintaining **Playwright** tests in **TypeScript**. Use it in any repo where you work with Playwright so the assistant follows best practices for E2E, component, API, visual regression, accessibility, security, i18n, Electron, and browser extension testing.

## Installation

```bash
npx skills add https://github.com/currents-dev/playwright-best-practices-skill
```

The skill is activity-based: the AI is directed to the right reference depending on what you're doing, so you get focused advice without loading everything at once.

## When the Skill Is Used

The skill triggers when the AI infers you need help with things like:

- Writing new E2E, component, API, visual regression, or accessibility tests
- Testing mobile/responsive layouts, touch gestures, or device emulation
- Implementing file uploads/downloads, date/time mocking, or WebSocket testing
- Handling OAuth popups, geolocation, permissions, or multi-tab flows
- Testing iframes, canvas/WebGL, service workers, or PWA features
- Testing Electron desktop apps or browser extensions
- Internationalization (i18n), locales, RTL layouts, or date/number formats
- Testing error states, offline mode, or network failure scenarios
- Security testing (XSS, CSRF, authentication, authorization)
- Performance testing with Web Vitals or Lighthouse
- Reviewing or refactoring Playwright test code
- Fixing flaky tests or debugging failures
- Setting up CI/CD, test coverage, or global setup/teardown
- Configuring projects, dependencies, parallel runs, or sharding

You don't have to mention "skill" or "Playwright best practices"; describe your task (e.g. "fix this flaky login test" or "add accessibility tests") and the AI will use the skill when it's relevant.

## What's Inside

**57 reference documents** organized into 8 categories:

### Core (`core/`)

| Topic                | Reference                   | Use for                                          |
| -------------------- | --------------------------- | ------------------------------------------------ |
| Test structure       | `test-suite-structure.md`   | Structure, config, E2E/component/API/visual tests |
| Locators             | `locators.md`               | Selectors, robustness, avoiding brittle locators |
| Assertions & waiting | `assertions-waiting.md`     | Expect APIs, auto-waiting, polling               |
| Page Object Model    | `page-object-model.md`      | POM structure and patterns                       |
| Fixtures & hooks     | `fixtures-hooks.md`         | Setup, teardown, auth, custom fixtures           |
| Test data            | `test-data.md`              | Factories, Faker, data-driven testing            |
| Annotations          | `annotations.md`            | skip, fixme, slow, test steps                    |
| Configuration        | `configuration.md`          | playwright.config.ts options                     |
| Global setup         | `global-setup.md`           | globalSetup/Teardown, DB migrations              |
| Projects             | `projects-dependencies.md`  | Project config, dependencies, filtering          |

### Debugging (`debugging/`)

| Topic          | Reference            | Use for                                    |
| -------------- | -------------------- | ------------------------------------------ |
| Debugging      | `debugging.md`       | Trace viewer, inspector, common issues     |
| Flaky tests    | `flaky-tests.md`     | Detection, diagnosis, fixing, quarantine   |
| Error testing  | `error-testing.md`   | Error boundaries, offline, network failures |
| Console errors | `console-errors.md`  | Capturing and failing on JS errors         |

### Testing Patterns (`testing-patterns/`)

| Topic               | Reference                 | Use for                                        |
| ------------------- | ------------------------- | ---------------------------------------------- |
| Accessibility       | `accessibility.md`        | Axe-core, keyboard nav, ARIA, focus management |
| API testing         | `api-testing.md`          | REST API testing, request context              |
| Component testing   | `component-testing.md`    | CT setup, mounting, props, mocking             |
| Visual regression   | `visual-regression.md`    | Screenshot comparison, thresholds              |
| File operations     | `file-operations.md`      | Upload, download basics                        |
| File upload/download| `file-upload-download.md` | Progress, cancellation, retry patterns         |
| Forms validation    | `forms-validation.md`     | Form testing, validation states                |
| Drag and drop       | `drag-drop.md`            | Drag-and-drop interactions                     |
| GraphQL testing     | `graphql-testing.md`      | GraphQL queries, mutations, mocking            |
| Canvas/WebGL        | `canvas-webgl.md`         | Canvas testing, charts, WebGL, games           |
| i18n                | `i18n.md`                 | Locales, RTL, date/number formats              |
| Electron            | `electron.md`             | Desktop apps, IPC, main/renderer process       |
| Browser extensions  | `browser-extensions.md`   | Popup, background, content scripts, APIs       |
| Security testing    | `security-testing.md`     | XSS, CSRF, auth security, authorization        |
| Performance testing | `performance-testing.md`  | Web Vitals, budgets, Lighthouse                |

### Advanced (`advanced/`)

| Topic            | Reference               | Use for                                     |
| ---------------- | ----------------------- | ------------------------------------------- |
| Authentication   | `authentication.md`     | Login flows, session storage, cookies       |
| Auth flows       | `authentication-flows.md` | MFA, password reset, complex auth         |
| Mobile testing   | `mobile-testing.md`     | Device emulation, touch gestures, viewports |
| Clock mocking    | `clock-mocking.md`      | Date/time mocking, timezones, timers        |
| Multi-context    | `multi-context.md`      | Popups, new tabs, OAuth flows               |
| Multi-user       | `multi-user.md`         | Collaboration, RBAC, concurrent actions     |
| Network advanced | `network-advanced.md`   | GraphQL, HAR, request modification          |
| Third-party      | `third-party.md`        | OAuth, payments, email/SMS mocking          |

### Browser APIs (`browser-apis/`)

| Topic           | Reference            | Use for                                     |
| --------------- | -------------------- | ------------------------------------------- |
| Browser APIs    | `browser-apis.md`    | Geolocation, permissions, clipboard, camera |
| WebSockets      | `websockets.md`      | Real-time testing, SSE, reconnection        |
| iFrames         | `iframes.md`         | Cross-origin, nested, dynamic iframes       |
| Service workers | `service-workers.md` | PWA, caching, offline, push notifications   |

### Architecture (`architecture/`)

| Topic             | Reference              | Use for                              |
| ----------------- | ---------------------- | ------------------------------------ |
| POM vs fixtures   | `pom-vs-fixtures.md`   | Choosing between patterns            |
| Test architecture | `test-architecture.md` | Test type selection, structure       |
| When to mock      | `when-to-mock.md`      | Mock vs real services decisions      |

### Frameworks (`frameworks/`)

| Topic   | Reference     | Use for                        |
| ------- | ------------- | ------------------------------ |
| React   | `react.md`    | React-specific testing patterns |
| Angular | `angular.md`  | Angular-specific testing        |
| Vue     | `vue.md`      | Vue/Nuxt testing patterns       |
| Next.js | `nextjs.md`   | Next.js SSR/SSG testing         |

### Infrastructure & CI/CD (`infrastructure-ci-cd/`)

| Topic            | Reference              | Use for                              |
| ---------------- | ---------------------- | ------------------------------------ |
| CI/CD            | `ci-cd.md`             | Pipelines, general CI setup          |
| GitHub Actions   | `github-actions.md`    | GitHub-specific workflows            |
| GitLab CI        | `gitlab.md`            | GitLab-specific pipelines            |
| Other providers  | `other-providers.md`   | CircleCI, Azure DevOps, Jenkins      |
| Docker           | `docker.md`            | Container setup, Playwright images   |
| Parallel/sharding| `parallel-sharding.md` | Sharding, parallel execution         |
| Performance      | `performance.md`       | Parallel runs, optimization          |
| Reporting        | `reporting.md`         | Test reporters, artifacts            |
| Test coverage    | `test-coverage.md`     | V8 coverage, reports, thresholds, CI |

The skill's `SKILL.md` maps your current activity to these references so the right content is used in context.

## License

MIT
