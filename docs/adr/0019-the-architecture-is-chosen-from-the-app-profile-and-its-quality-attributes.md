# The architecture is chosen from the app profile and its quality attributes

ADR 0018 had each pack declare one default architecture, and setup wrote it into every project on that stack. A CRUD admin tool, a rules-heavy domain service and a high-volume event processor on the same stack all got the same shape, and the architecture tests then locked it in. What should decide an architecture, what the app does and the quality attributes it must meet, was never asked or written down, so it was never judged either.

So the architecture is chosen, and the ADR says why:

- **Packs hold architecture variants.** Each pack declares a few named variants. Each one has a title, the doc stating its rules, the rules its architecture test enforces, and a statement of the app profiles and quality attributes it fits and the ones it doesn't. Exactly one is the default. The knowledge of what fits lives in the pack, so adding a variant is a pack change, and the skill that chooses stays stack-agnostic.
- **The choice rests on the app profile and the quality attributes.** `/core:architecture` asks for them, picks a variant per stack, and names the input that forced each choice. It records them in the architecture ADR's App profile, Quality attributes, Chosen variants and Rejected variants sections, citing current guidance for each rejection.
- **A skipped choice is marked as unchosen.** With no architecture ADR and no grill, setup writes each pack's default variant. The App profile and Quality attributes sections say *Not recorded*, and `setup --check` reports the ADR until they are recorded, so the gap stays visible.
- **kotlin-spring ships three variants:** layered per domain for CRUD with simple rules, domain modules with a pure core (the default) for heavy rules, and event-driven with separate read and write models and an outbox for high volume and event streams. Splitting by domain at the top and layering within each follows Fowler's [PresentationDomainDataLayering](https://martinfowler.com/bliki/PresentationDomainDataLayering.html). The outbox is Spring Modulith's [Event Publication Registry](https://docs.spring.io/spring-modulith/reference/events.html#publication-registry). The event-driven variant is kept for the workloads that need it because CQRS ["adds risky complexity"](https://martinfowler.com/bliki/CQRS.html) to most systems.
- **react ships one variant, feature folders.** A form-and-table admin app is feature folders with one feature per resource, under the same rules: imports point from pages to features to shared code, and no feature reaches into another's internals. That is also [bulletproof-react's](https://github.com/alan2207/bulletproof-react/blob/master/docs/project-structure.md) layout. An admin variant would add no rule a test could tell apart, so it would be a second name for the same shape. A variant is added when its rules differ.

This amends ADR 0018's single default architecture per pack.

## Considered options

- **Keep one default per pack.** This is what this ADR replaces. The shape that matters most is handed out without asking, and a wrong shape is expensive to change once code and tests follow it.
- **Let the skill choose without pack variants**, inventing a structure per project. Every project would get a one-off shape with no starter test to enforce it, and the reasoning would be redone each time instead of kept in the pack.
- **Make the grill mandatory at setup.** Setup would then block on a decision the developer may not be ready to make. The default with the gap marked keeps setup moving and still leaves the gap visible.
