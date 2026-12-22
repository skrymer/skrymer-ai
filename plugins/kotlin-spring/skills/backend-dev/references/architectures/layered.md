# Layered per domain

The backend is a modular monolith whose domains are thin. Each domain is one top-level package,
layered as presentation, service and data access, with dependencies pointing down
([Fowler, PresentationDomainDataLayering](https://martinfowler.com/bliki/PresentationDomainDataLayering.html):
split the top level by domain, and layer inside each). The entities are the persistence model,
since the rules are too few to earn a separate domain model.

```
<base package>/
  <domain>/
    web/           controllers and DTOs: HTTP in, service calls, HTTP out
    service/       one use case each: validation, the domain's few rules, transactions
    persistence/   entities and repositories
  shared/          the few types every domain uses (money, ids, the current-owner bean)
```

- **Dependencies point down.** `web` depends on `service`; `service` depends on `persistence`;
  `persistence` depends on neither, and nothing depends on `web`.
- **`web` never reaches `persistence`.** A controller calls a service, and returns DTOs, never an
  entity, so the table's shape isn't the API's.
- **Domains talk through their services.** One domain calls another's `service`, never its `web`
  or `persistence`, and never writes another domain's tables. The domains depend on each other in
  one direction only: two that need each other share a type in `shared`, or one publishes an
  event the other listens for.
- **A domain's code sits in its layers.** Every package inside a domain is under `web`, `service`
  or `persistence`, so each rule reaches it; a domain's configuration goes in the layer whose rules
  fit it. Layer names are the domains' own: app-wide code names no package after a layer
  (`config.jooq`, not `config.persistence`), or its parent is taken for a domain. The test takes
  each package holding a `@SpringBootApplication` or `@SpringBootConfiguration` class as a base
  package, so a module with neither adds its base package to the test's `bases`.
- **The rules live in the service.** A controller translates HTTP and a repository queries; a
  rule found in either moves into the service. When a domain's rules grow past a handful of
  checks, it outgrows this variant: amend the architecture ADR to domain modules.
- **`shared` stays small.** A type moves there only when a second domain needs it, and it holds no
  rule that belongs to one domain.
