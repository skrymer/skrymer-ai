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

- **The domain is pure.** `domain` imports no Spring, JPA, jOOQ, Jackson or servlet type, and
  nothing from `service`, `api` or `persistence`. Invariants live in the domain types, in an
  `init` block or a factory.
- **Dependencies point inward.** `api` and `persistence` depend on `service` and `domain`;
  `service` depends on `domain`; nothing depends on `api`. A repository's interface sits
  where the service that calls it can see it, and its implementation in `persistence`.
- **Domains talk through their services.** One domain calls another's `service` layer or reads
  its published domain types, never its `persistence` or `api`, and never
  writes another domain's tables.
- **Controllers and repositories hold no rules.** A controller translates HTTP to a service call
  and back. A repository maps records to domain objects at the boundary. A rule found in either
  moves into the domain.
- **`shared` stays small.** A type moves there only when a second domain needs it, and it holds no
  rule that belongs to one domain.
