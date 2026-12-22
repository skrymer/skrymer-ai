# Domain modules, each with a pure core

The backend is a modular monolith. Each domain (a bounded context, or a part of one the
glossary names) is one top-level package, and the dependencies inside it point inward, toward a
domain that knows nothing of Spring, the database or HTTP.

```
<base package>/
  <domain>/
    domain/        types, invariants and rules; plain Kotlin
    service/       services orchestrating the domain, one use case each, transactions
    api/           controllers and DTOs: HTTP in, domain calls, HTTP out
    persistence/   repositories mapping rows to domain types
  shared/          the few types every domain uses (money, ids, the current-owner bean)
```

- **The domain is pure.** `domain` imports no Spring, JPA, jOOQ, Jackson, JDBC or servlet type, and
  nothing from `service`, `api`, `persistence` or the app-wide code outside every domain.
  Invariants live in the domain types, in an `init` block or a factory.
- **Dependencies point inward.** `api` and `persistence` depend on `service` and `domain`;
  `service` depends on `domain`; nothing depends on `api`. A repository's interface sits where the
  service that calls it can see it, and its implementation in `persistence`.
- **Domains talk through their services.** One domain calls another's `service` layer or reads its
  published domain types, never its `persistence` or `api`, and never writes another domain's
  tables. The domains depend on each other in one direction only: two that need each other share a
  type in `shared`, or one reacts to the other's event.
- **Outside the domains is framework code only.** A package outside every domain and `shared`, such
  as configuration or security, is app-wide wiring. Plain Kotlin, such as a pure engine, goes in a
  domain's `domain`, where its purity is checked, or in `shared` when several domains use it.
- **A domain's code sits in its layers.** Every package inside a domain is under `domain`,
  `service`, `api` or `persistence`, so each rule reaches it; a domain's configuration goes in the
  layer whose rules fit it. Layer names are the domains' own: app-wide code names no package after
  a layer (`config.jooq`, not `config.persistence`), or its parent is taken for a domain. The test
  takes each package holding a `@SpringBootApplication` or `@SpringBootConfiguration` class as a
  base package, so a module with neither adds its base package to the test's `bases`.
- **Controllers and repositories hold no rules.** A controller translates HTTP to a service call
  and back. A repository maps records to domain objects at the boundary. A rule found in either
  moves into the domain.
- **`shared` stays small.** A type moves there only when a second domain needs it, and it holds no
  rule that belongs to one domain.
