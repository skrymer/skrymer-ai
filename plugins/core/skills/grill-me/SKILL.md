---
name: grill-me
description: Interview the user relentlessly about a plan or design until reaching shared understanding, resolving each branch of the decision tree. Use when user wants to stress-test a plan, get grilled on their design, or mentions "grill me".
---

Interview me relentlessly about every aspect of this plan until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Ask the questions one at a time. Each reply ends with exactly one question for the user and holds no other: no follow-up, no "or" joining two questions, no request for docs. Anything else you'd ask waits for a later turn. Ask whether your recommended answer holds, and only that: a number you propose, such as a margin or a limit, belongs in the recommendation. "Do you agree, and if so, what margin?" is two questions.

If a question can be answered by exploring the codebase, explore the codebase instead.

When the user adds something to the plan that a user could get without the rest, ask next whether it becomes an issue of its own, and recommend that it does.

When the user hands you an issue from the tracker to grill, by its number, link or file, read [the issues around it](../../reference/issues-around-a-plan.md) before your first recommendation, and follow it.

Before you recommend an answer that rests on a technology or a practice (a library, a pattern, a usual target), search the web for current guidance with your web search and fetch tools: official documentation and upstream vendors first, then recent practitioner sources. Cite what the recommendation rests on, inside the recommendation. The research changes no other rule: still one question, with one recommended answer. Without web tools, don't look for another way in: add "(unchecked: no web access)" to the recommendation, and nothing more.
