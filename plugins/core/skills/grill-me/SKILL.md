---
name: grill-me
description: Interview the user relentlessly about a plan or design until reaching shared understanding, resolving each branch of the decision tree. Use when user wants to stress-test a plan, get grilled on their design, or mentions "grill me".
---

Interview me relentlessly about every aspect of this plan until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Ask the questions one at a time. Each reply ends with exactly one question for the user and holds no other: no follow-up, no "or" joining two questions, no request for docs. Anything else you'd ask waits for a later turn.

If a question can be answered by exploring the codebase, explore the codebase instead.

Before you recommend an answer that rests on a technology or a practice (a library, a pattern, a usual target), search the web for current guidance with your web search and fetch tools: official documentation and upstream vendors first, then recent practitioner sources. Cite what the recommendation rests on, inside the recommendation. The research changes no other rule: still one question, with one recommended answer. Without web tools, don't look for another way in: add "(unchecked: no web access)" to the recommendation, and nothing more.
