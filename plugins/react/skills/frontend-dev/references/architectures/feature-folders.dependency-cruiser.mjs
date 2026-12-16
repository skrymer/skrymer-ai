/**
 * The architecture check: dependency-cruiser rules encoding the feature-folders variant,
 * feature-folders.md, feature folders each behind a public index. The react pack's `check` runs it
 * over the whole root. Each rule's comment is what a failure prints: what is forbidden and what to
 * do instead. A failure is fixed in the code, or the architecture ADR and these rules are amended
 * together. Never weaken a rule, narrow its scope or delete it to make a change pass.
 *
 * The paths hold for a Vite app (src/), a Remix or React Router one (app/, routes in app/routes/)
 * and a Next.js one (top-level folders, routes in app/). Code outside api/ reaches the API through
 * the TanStack Query options Hey API generates: a rule keeps its SDK and fetch client in api/, another
 * axios. `fetch` is a global, not an import, so no rule here can see it: the design reviewer judges a
 * component that fetches directly.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Where source folders sit: under src/ (Vite), app/ (Remix) or the root (Next.js). */
const BASE = '^(?:src/|app/)?'
const FEATURE = '(?:^|/)features/'
const INDEX = `${FEATURE}[^/]+/index\\.[cm]?[jt]sx?$`
/**
 * Route modules: anything under pages/ or routes/, Remix's root module, and Next.js's route files
 * in app/ (a page, layout or route handler). Remix keeps shared code in app/ too, so only those
 * file names count there, and none inside a shared or feature folder.
 */
const ROUTE_FILE = '(?:page|layout|template|loading|error|global-error|not-found|default|route)\\.[jt]sx?$'
const PAGE = [
  `${BASE}(?:pages|routes)/`,
  '^app/root\\.[jt]sx?$',
  `^(?:src/)?app/${ROUTE_FILE}`,
  `^(?:src/)?app/(?!(?:components|hooks|utils|lib|features)/).*/${ROUTE_FILE}`,
]
const SHARED = `${BASE}(?:components|hooks|utils|lib|api)/`
/** Tests, their mocks and their setup, which may stub what the code they test imports, or point the generated client at jsdom's page. */
const TEST = ['\\.(?:test|spec)\\.[cm]?[jt]sx?$', '(?:^|/)__mocks__/', '(?:^|/)setupTests\\.[jt]sx?$', '(?:^|/)test/(?:setup|utils)\\.[cm]?[jt]sx?$']
/** The SDK and the fetch client Hey API generates, by the names it gives them, wherever its output is: not its TanStack Query options. */
const GENERATED_CALLS = '(?:^|/)(?:sdk|client)\\.gen\\.[cm]?[jt]sx?$'
/** The config holding the path aliases, such as @/, beside this file whatever directory the check runs from. */
const ALIASES = ['tsconfig.app.json', 'tsconfig.json', 'jsconfig.json'].map((name) => join(import.meta.dirname, name)).find(existsSync)

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'feature-internals-from-another-feature',
      severity: 'error',
      comment:
        "A feature imports another feature's internals. Import only what that feature's index.ts exports: " +
        'export it there deliberately, or move the shared piece down into components/, hooks/ or utils/.',
      from: { path: `${FEATURE}([^/]+)/` },
      to: { path: FEATURE, pathNot: [`${FEATURE}$1/`, INDEX] },
    },
    {
      name: 'feature-internals-from-outside',
      severity: 'error',
      comment:
        "Code outside features/ imports a feature's internals. Import from the feature's index.ts instead, " +
        'and export what you need there.',
      from: { pathNot: FEATURE },
      to: { path: FEATURE, pathNot: INDEX },
    },
    {
      name: 'shared-imports-a-feature',
      severity: 'error',
      comment:
        'Shared code (components/, hooks/, utils/, lib/, api/) imports a feature. Dependencies point down. ' +
        'Move what it needs into shared code, or pass it in from the feature as a prop or argument.',
      // A Next.js route handler under app/api/ is a route, not shared code.
      from: { path: SHARED, pathNot: PAGE },
      to: { path: FEATURE },
    },
    {
      name: 'imports-a-page',
      severity: 'error',
      comment:
        'A feature or shared code imports a page or route. Dependencies point down. Move what it needs into ' +
        'the feature or into shared code, and let the page import that.',
      from: { path: [FEATURE, SHARED], pathNot: PAGE },
      to: { path: PAGE },
    },
    {
      name: 'generated-client-outside-api',
      severity: 'error',
      comment:
        "Code outside api/ imports the generated SDK or fetch client. Call useQuery or useMutation with the options " +
        "generated in @tanstack/react-query.gen.ts, or the feature's hook that wraps them.",
      from: { pathNot: [`${BASE}api/`, ...TEST] },
      to: { path: GENERATED_CALLS },
    },
    {
      name: 'http-client-outside-api',
      severity: 'error',
      comment:
        "Code outside api/ imports axios. Call useQuery or useMutation with the options generated in api/, or " +
        "the feature's hook that wraps them.",
      from: { pathNot: [`${BASE}api/`, ...TEST] },
      to: { path: '(?:^|/)node_modules/axios/|^axios$' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Build output and reports at the root.
    exclude: { path: '^(?:dist|build|coverage|out|\\.next|storybook-static|playwright-report|test-results)/' },
    tsPreCompilationDeps: true,
    ...(ALIASES && { tsConfig: { fileName: ALIASES } }),
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default', 'types'] },
  },
}
