# Feature folders, each behind a public index

The frontend is split by feature, the way the glossary splits the domain. Each feature owns its
components, hooks and tests, and shows the rest of the app only what its index exports. Pages
compose features; shared code sits below them all.

```
src/
  pages/           one per route: composes features, holds no domain logic (in a framework
                   with file routing, its route files instead: Next.js app/, Remix routes/)
  features/
    <feature>/
      index.ts     the feature's public interface: what other code may import
      ...          its components, hooks, schemas and tests
  components/      shared presentational components (the design system's, shadcn's)
  hooks/           hooks a second feature needs
  utils/           pure presentation helpers
  api/             the client generated from the backend's spec, and the query setup
```

- **A feature's internals are its own.** Code outside `features/<feature>/` imports only from its
  `index.ts`. A deep import into another feature is the coupling this layout exists to prevent.
- **Features don't import each other's internals, and rarely each other.** When two features
  need the same thing, it moves down into `components/`, `hooks/` or `utils/`, or one feature's
  index exports it deliberately.
- **Dependencies point down.** `pages` may import `features` and shared code; `features` may
  import shared code; shared code imports no feature and no page.
- **The API is reached through the data layer.** Components pass the options generated in `api/`
  to TanStack Query, `useQuery(getThingOptions(...))`, or call a feature hook that wraps them where
  the feature adds to the call, such as a mutation's refresh and its error. No component fetches
  directly, and only `api/` and the tests' setup import the generated SDK and fetch client.
- **A page holds no rule.** It lays features out and wires the route's parameters into them.
  Domain verdicts come from the backend, and presentation logic lives in the feature.
