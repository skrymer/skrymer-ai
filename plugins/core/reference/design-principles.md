# Design principles

The principles a change is built to and judged against: by the TDD refactor step while building,
and by the design reviewer at sign-off. The primary ones come first, in the order AI-written code
most often breaks them. A project's own rules sit above all of them: its ADRs, its `CONTEXT.md`,
and its stacks' playbooks. A principle never overrides a recorded decision.

Each principle names the smell it shows up as. The refactoring catalog
([tdd/refactoring.md](../skills/tdd/refactoring.md)) maps each smell to the move that removes it.

## Primary

1. **Reuse what exists.** Before writing a helper, a type or a pattern, find the one the codebase
   already has and use it. Duplicating code that exists is the most common failure in AI-written
   code. A *new* abstraction waits for the third copy (the rule of three): two similar pieces are
   cheaper than the wrong abstraction. Smell: Duplicated Code, a second way to do one thing.
2. **Build what the issue asks, no more (YAGNI, KISS).** No cache, option, flag, extension point or
   interface the change doesn't need now. An interface with one implementation is a hypothetical
   seam: one adapter is hypothetical, two make it real. Handle the failures that can happen, not
   the ones that can't. Smell: Speculative Generality.
3. **Deep modules.** A module earns its interface by hiding more than it exposes. A wrapper that
   only renames or forwards a call adds interface and hides nothing: inline it. Apply the deletion
   test: if deleting the module makes its complexity vanish, it was a pass-through; if the
   complexity reappears across its callers, it was earning its keep. Smell: Middle Man, a shallow
   module ([tdd/deep-modules.md](../skills/tdd/deep-modules.md)).
4. **High cohesion, low coupling.** What changes together lives together; what changes for
   different reasons lives apart. A module knows as little as it can about the others: their
   interfaces, never their internals. Smell: Divergent Change, Shotgun Surgery, Feature Envy, Large
   Class.
5. **Dependencies point one way.** The domain depends on nothing outside it, and the edges (web,
   persistence, framework, UI) depend on the domain, never the reverse. A module depends on
   another's public interface, never its internals. Where the project records its architecture in
   an ADR, that ADR names the layers or modules and the direction between them, and any
   architecture tests the project runs enforce what they can express.
6. **Types carry the meaning.** Parse, don't validate: turn raw input into a type that can only
   hold valid values, once, at the edge, and pass that type inward. Make illegal states
   unrepresentable. No sentinel values (an empty string for "none", `-1` for "missing"): absence
   is a nullable or optional type. Fix the declaration rather than patching each call site.
   Smell: Primitive Obsession, a check repeated at each use.
7. **No defensive bloat.** A check on a value the type already guarantees, a `try` that swallows an
   error, a fallback that hides a failure: each makes a bug quieter. An error the code can't
   handle propagates to a layer that can, and is reported where the user can act on it.
8. **Follow the conventions that are there.** Name, structure, handle errors and test the way the
   surrounding code does, unless the change sets out to replace the convention everywhere. A second
   way of doing something is a cost every later reader pays. The playbooks and the existing code
   are the reference, not a style from elsewhere.
9. **Functional core, imperative shell.** Decisions are pure functions of their inputs: the
   domain rules, the calculations, the verdicts. I/O, time, randomness and framework calls live in
   a thin shell around them, and are passed in as values or parameters. Smell: Mutable Data, a
   rule that needs a database or a clock to test.

## Secondary lenses

Useful for naming a problem the primary principles already point at. A finding never rests on one
of these alone, since applied mechanically they push toward the abstraction the primary ones warn
against.

- **SOLID.** Single responsibility is cohesion (4). Open/closed is earned by a second variant,
  never built for an imagined one (2). Liskov: a subtype honours its supertype's contract.
  Interface segregation: a caller depends only on what it uses. Dependency inversion is the
  one-way rule (5).
- **Law of Demeter, tell-don't-ask.** A unit talks to its collaborators, not theirs. A chain of
  getters reaching through objects, or a decision made outside the object that owns the data, is
  Feature Envy (4).
- **Command-query separation.** A function either changes state or answers a question, not both.
  Smell: a getter with a side effect.
