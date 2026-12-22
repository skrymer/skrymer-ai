# Event-driven, with separate read and write models

The backend is a modular monolith whose domains are joined by events. Each domain is one
top-level package with a pure core, as in domain modules, and its writes and reads take separate
paths: commands change the write model and publish domain events in the same transaction, and
projections built from those events serve the reads. The events are recorded in an outbox as
part of the transaction, so a crash between commit and delivery loses none
([Spring Modulith, the Event Publication Registry](https://docs.spring.io/spring-modulith/reference/events.html#publication-registry)).
CQRS adds real complexity, so this variant is for the load or the events that need it
([Fowler, CQRS](https://martinfowler.com/bliki/CQRS.html)).

```
<base package>/
  <domain>/
    domain/        aggregates, invariants and the domain events they raise; plain Kotlin
    command/       command handlers: load an aggregate, change it, save it, publish its events
    query/         read models and the projections that build them from events
    api/           controllers and DTOs: commands in, queries out
    persistence/   the write model's repositories
    messaging/     adapters to and from the broker: inbound listeners, outbound externalization
  shared/          the few types every domain uses (money, ids, the current-owner bean)
```

- **The domain is pure.** `domain` imports no Spring, JPA, jOOQ, Jackson, JDBC, servlet or
  messaging type, and nothing from the other layers or the app-wide code outside every domain.
  Invariants live in the aggregates.
- **Writes and reads take separate paths.** `command` never reads a projection to decide, and
  `query` never changes the write model; a read model is changed only by its projection.
- **A state change publishes its event in the same transaction.** A command handler publishes the
  domain event through Spring's `ApplicationEventPublisher` inside its transaction, and the event
  publication registry records it as the outbox. Nothing sends to a broker directly from a command.
- **Domains talk through events.** One domain reacts to another's published events with an
  `@ApplicationModuleListener`, and never calls its `command`, `persistence` or `messaging`. A
  query may read another domain's published read model. The domains depend on each other in one
  direction only, so two that need each other's types share them in `shared`.
- **Outside the domains is framework code only.** A package outside every domain and `shared`, such
  as broker configuration or security, is app-wide wiring. Plain Kotlin, such as a pure engine,
  goes in a domain's `domain`, where its purity is checked, or in `shared` when several domains use
  it.
- **A domain's code sits in its layers.** Every package inside a domain is under `domain`,
  `command`, `query`, `api`, `persistence` or `messaging`, so each rule reaches it; a domain's
  configuration goes in the layer whose rules fit it. Layer names are the domains' own: app-wide
  code names no package after a layer (`config.jooq`, not `config.persistence`), or its parent is
  taken for a domain. The test takes each package holding a `@SpringBootApplication` or
  `@SpringBootConfiguration` class as a base package, so a module with neither adds its base
  package to the test's `bases`.
- **Listeners are idempotent.** An event is delivered at least once, so a listener or projection
  that sees it twice leaves the same state.
- **The broker stays at the edge.** Within a domain, only `messaging` imports a broker client, and
  app-wide broker configuration sits outside every domain. An event leaves the application through
  externalization from the registry, never from a handler. The domain marks an event for it with
  jMolecules' `@Externalized`, which is plain Kotlin, or `messaging` routes it from an
  `EventExternalizationConfiguration` bean ([Spring Modulith, externalizing
  events](https://docs.spring.io/spring-modulith/reference/events.html#externalization)).
- **`shared` stays small.** A type moves there only when a second domain needs it, and it holds no
  rule that belongs to one domain.
