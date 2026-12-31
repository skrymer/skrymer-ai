---
name: grill-with-docs
description: Grilling session that challenges your plan against the existing domain model, sharpens terminology, and updates documentation (CONTEXT.md, ADRs) inline as decisions crystallise. Use when user wants to stress-test a plan against their project's language and documented decisions.
---

A correction you could describe in one sentence (a wrong word, a typo, a broken thing put back to what was meant) needs no grilling: say so in a line and go straight to a failing test under `/core:tdd`. Grill it all the same when it adds or changes what a screen, an endpoint, a job or a rule over data does, who may do something, or behaviour an existing test pins, when it touches more than one module, a public API or a migration, or when its cause is unclear. The TDD gate and the sign-off run either way.

<what-to-do>

Interview me relentlessly about every aspect of this plan until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Ask the questions one at a time. Each reply ends with exactly one question for the user and holds no other: no follow-up, no "or" joining two questions, no request for docs. Anything else you'd ask waits for a later turn. Ask whether your recommended answer holds, and only that: a number you propose, such as a margin or a limit, belongs in the recommendation. "Do you agree, and if so, what margin?" is two questions. Wait for the answer before continuing.

If a question can be answered by exploring the codebase, explore the codebase instead.

When the user adds something to the plan that a user could get without the rest, ask next whether it becomes an issue of its own, and recommend that it does.

When the user hands you an issue from the tracker to grill, by its number, link or file, read [the issues around it](../../reference/issues-around-a-plan.md) before your first recommendation, and follow it.

Before you recommend an answer that rests on a technology or a practice (a library, a pattern, a usual target), search the web for current guidance with your web search and fetch tools: official documentation and upstream vendors first, then recent practitioner sources. Cite what the recommendation rests on, inside the recommendation. The research changes no other rule: still one question, with one recommended answer. Without web tools, don't look for another way in: add "(unchecked: no web access)" to the recommendation, and nothing more.

</what-to-do>

<supporting-info>

## Domain awareness

During codebase exploration, also read the existing domain documentation. The session's skrymer-ai context lists the project's domain contexts: each is a directory holding its `CONTEXT.md` glossary and its `docs/adr/`. It also links the rules for reading them. If the context is missing, tell the user to run `/core:setup`.

Most projects have one context, the repo root:

```
/
├── CONTEXT.md
├── docs/
│   └── adr/
│       ├── 0001-event-sourced-orders.md
│       └── 0002-postgres-for-write-model.md
└── src/
```

With several contexts, a root `CONTEXT-MAP.md` says how they relate, and the root `docs/adr/` holds the system-wide decisions:

```
/
├── CONTEXT-MAP.md
├── docs/
│   └── adr/                          ← system-wide decisions
├── src/
│   ├── ordering/
│   │   ├── CONTEXT.md
│   │   └── docs/adr/                 ← context-specific decisions
│   └── billing/
│       ├── CONTEXT.md
│       └── docs/adr/
```

Create files lazily — only when you have something to write. If no `CONTEXT.md` exists, create one when the first term is resolved. If no `docs/adr/` exists, create it when the first ADR is needed.

Grill in the conversation, never in plan mode, which blocks the writes to `CONTEXT.md` and the ADRs.

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with the existing language in `CONTEXT.md`, call it out immediately. "Your glossary defines 'cancellation' as X, but you seem to mean Y — which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account' — do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Settle the states and the choices

When the plan adds or changes what a screen, an endpoint, a job or a rule over data does, settle its states before you finish, unless the user already accepted them in this session, as [the states reference](../../reference/states.md) says. In the same list, put each choice that reference names and the session hasn't settled, an existing test the plan changes among them, for any plan. Name there too each criterion you'd mark `[important]` or `[low]`, with why, and recommend an issue of its own for those of another level that could ship apart, as that reference's *What matters most* says. The whole list with your proposed answers is one question: does the user accept it? Don't ask one of them ahead of the list, even one the others depend on. The answers go into the issue's acceptance criteria, or into your closing summary when there is no issue yet.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code cancels entire Orders, but you just said partial cancellation is possible — which is right?"

### Update CONTEXT.md inline

When a term is resolved, update `CONTEXT.md` right there. Don't batch these up — capture them as they happen. Use the format in [CONTEXT-FORMAT.md](./CONTEXT-FORMAT.md).

Don't couple `CONTEXT.md` to implementation details. Only include terms that are meaningful to domain experts.

### Offer ADRs sparingly

Only offer to create an ADR when all three are true:

1. **Hard to reverse** — the cost of changing your mind later is meaningful
2. **Surprising without context** — a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off** — there were genuine alternatives and you picked one for specific reasons

If any of the three is missing, skip the ADR. Use the format in [ADR-FORMAT.md](./ADR-FORMAT.md).

</supporting-info>
