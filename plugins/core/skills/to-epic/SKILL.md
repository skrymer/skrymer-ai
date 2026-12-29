---
name: to-epic
description: Turn the current conversation context into an epic and publish it to the project issue tracker. Use when user wants to create an epic from the current context.
---

This skill takes the current conversation context and codebase understanding and produces an epic. Do NOT interview the user — just synthesize what you already know.

A correction you could describe in one sentence (a wrong word, a typo, a broken thing put back to what was meant) needs no epic: say so in a line and go straight to a failing test under `/core:tdd`. Write the epic all the same when it adds or changes what a screen, an endpoint, a job or a rule over data does, who may do something, or behaviour an existing test pins, when it touches more than one module, a public API or a migration, or when its cause is unclear. The TDD gate and the sign-off run either way.

The session's skrymer-ai context names the issue tracker, links how to use it, and maps the triage roles to this project's labels. If it is missing, tell the user to run `/core:setup`.

## Process

1. Explore the repo to understand the current state of the codebase, if you haven't already. Use the vocabulary of the project's domain glossaries (`CONTEXT.md` in each domain context the session's skrymer-ai context lists) throughout the epic, and respect any ADRs in the area you're touching.

2. Sketch out the seams at which you're going to test the feature. Existing seams should be preferred to new ones. Use the highest seam possible. If new seams are needed, propose them at the highest point you can.

Check with the user that these seams match their expectations.

3. Write the epic using the template below, then publish it to the project issue tracker. Apply the label mapped to the `ready-for-agent` role - no need for additional triage.

<epic-template>

## Problem Statement

The problem that the user is facing, from the user's perspective.

## Solution

The solution to the problem, from the user's perspective.

## User Stories

A LONG, numbered list of user stories. Each user story should be in the format of:

1. As an <actor>, I want a <feature>, so that <benefit>

<user-story-example>
1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending
</user-story-example>

This list of user stories should be extremely extensive and cover all aspects of the feature.

## Implementation Decisions

A list of implementation decisions that were made. This can include:

- The modules that will be built/modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

Do NOT include specific file paths or code snippets. They may end up being outdated very quickly.

Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it within the relevant decision and note briefly that it came from a prototype. Trim to the decision-rich parts — not a working demo, just the important bits.

## Testing Decisions

A list of testing decisions that were made. Include:

- A description of what makes a good test (only test external behavior, not implementation details)
- Which modules will be tested
- Prior art for the tests (i.e. similar types of tests in the codebase)

## Out of Scope

A description of the things that are out of scope for this epic.

## Further Notes

Any further notes about the feature.

</epic-template>
