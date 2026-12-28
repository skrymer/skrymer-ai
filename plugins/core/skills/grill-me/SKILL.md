---
name: grill-me
description: Interview the user relentlessly about a plan or design until reaching shared understanding, resolving each branch of the decision tree. Use when user wants to stress-test a plan, get grilled on their design, or mentions "grill me".
---

Interview me relentlessly about every aspect of this plan until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Ask the questions one at a time. Each reply ends with exactly one question for the user and holds no other: no follow-up, no "or" joining two questions, no request for docs. Anything else you'd ask waits for a later turn.

If a question can be answered by exploring the codebase, explore the codebase instead.

When the user hands you an issue from the tracker to grill, by its number, link or file, look at the open issues around it before your first recommendation: those it names, those that name it, and the others under its epic. Go by their titles, and open only those that could touch this plan. If an answer you would recommend changes, or loses its main reason, with what one of them does or with which of the two comes first, ask which comes first before you ask for the answer that rests on it. Name the issue, and say what hangs on the order, such as real data that would exist before it lands, as a reason and not as a second question. Ask even when one order looks likely: an issue marked ready isn't an issue that comes first. When the tracker or the user has settled the order, use it and don't ask. A later issue only decides between answers to this plan's questions, so it adds nothing to build now. Say nothing of an issue that changes no answer. A plan the user describes in their own words has no issues around it: don't look for any, and don't mention the tracker.

Before you recommend an answer that rests on a technology or a practice (a library, a pattern, a usual target), search the web for current guidance with your web search and fetch tools: official documentation and upstream vendors first, then recent practitioner sources. Cite what the recommendation rests on, inside the recommendation. The research changes no other rule: still one question, with one recommended answer. Without web tools, don't look for another way in: add "(unchecked: no web access)" to the recommendation, and nothing more.
