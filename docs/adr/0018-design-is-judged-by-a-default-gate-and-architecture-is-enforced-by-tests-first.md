# Design is judged by a default gate, and architecture is enforced by tests first

A change that passed every gate could still be badly designed. Code review hunts correctness bugs, simplify cleans up the diff it is given, and nothing judged coupling, cohesion, dependency direction or speculative generality. Those are exactly where AI-written code fails most: duplicating code that exists instead of reusing it, abstraction nobody asked for, shallow wrappers, drift from the codebase's conventions, weakened types and defensive bloat (GitClear 2025; Böckeler, "Harness engineering for coding agent users", Apr 2026). DORA 2025 finds AI amplifies loosely coupled architectures and does little for tightly coupled ones.

So design gets two layers, each where it is strongest:

- **Core states the design principles once**, in one reference doc, primary ones in the order AI-written code breaks them and secondary lenses after. The TDD refactor step builds to them, and the **design-review** gate judges against them.
- **design-review is on by default**, directly after code-review in core's order and in the same judging message. A fresh read-only design reviewer judges the diff against the principles, the project's ADRs and glossaries, and the playbooks the changed files follow, which the sign-off plan names from the project's skill rules. Every finding quotes the written rule it rests on and names its cost, or the reviewer drops it, and it goes through fix-or-justify like any other. A design fix usually keeps behaviour, so no test can go red for it: it is recorded as REFACTORED, with its commit and the passing check, and the resolutions pass checks the commit does the remedy and changes no assertion. This amends ADR 0013's order and its judging roles.
- **Architecture is decided once and enforced by tests first.** Each pack declares a default architecture; setup records the project's as an ADR, and each stack's `check` runs architecture tests that encode it. A rule a test can express is enforced deterministically, before any agent runs; the design reviewer judges only what the tests can't express. A design finding that recurs becomes a lint or architecture-test rule.

## Considered options

- **Opt-in, like security and language.** Design quality is not a check a project chooses: it is part of a change being done, and an opt-in gate is one nobody remembers to select.
- **Fold design into the code-reviewer.** Its effort level and rubric are tuned for correctness, and mixing taste into it raises the noise on the findings that matter most. A separate agent keeps each report narrow.
- **Let the reviewer judge architecture alone, with nothing recorded or tested.** An LLM catches a boundary violation only probabilistically and at a cost on every run; a test catches it every time for nothing, with a message that tells the agent the fix. Without a recorded architecture, the reviewer also has no rule to cite, and its findings become taste.
- **Block on a finding with no cited rule.** Unanchored design findings are the noise that teaches people to ignore a reviewer; requiring the rule keeps every finding arguable against something written.
