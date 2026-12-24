# Settle the states and choices before the build

An issue that adds or changes a screen, an endpoint or a job has more states than its happy path. Each one nobody settled comes up in the sign-off, one finding at a time ([ADR 0060](https://github.com/skrymer/skrymer-ai/blob/main/docs/adr/0060-the-sign-off-judges-once-in-one-batch-sizes-itself-to-the-change-and-stops-after-two-rounds.md)). So they are settled with the user first, and written as acceptance criteria.

## The states

**A screen**, for the data it reads and the actions it offers:

- **Loading:** what shows on the first load, and whether earlier data stays during a re-read.
- **Empty:** what shows when there is nothing yet, and when a filter matches nothing.
- **One request failed:** what still shows, and where the error does. Only with more than one request.
- **Every request failed:** one message or several.
- **Retry:** what offers it, and which requests it reads again.
- **An action pending or refused:** what the user can do meanwhile, and what is kept of what they entered.

**An endpoint or a job**, for its input and what it reads:

- **The first and last valid value** of each range, length or date, and whether each is included.
- **A value outside them, or one that doesn't parse:** the refusal and its reason.
- **Nothing found:** an empty list, or a not-found.
- **The same request twice**, where it writes.

**Either**, where it depends on the date: the day, month or year turning over while it is open or running, and whose time zone decides.

## The choices

Any issue may also raise choices that would otherwise wait for the sign-off. Take only one whose answer a user or a caller would notice, and that has more than one sensible answer. How the code is arranged, such as what a refactor moves, is yours to decide, so a refactor has none. Look for these:

- **Behaviour that changes:** what the change does differently from today, and each existing test that pins the old behaviour. Search the tests for it.
- **How something new reads:** an amount, a date, a unit or a label, where the design document doesn't say.
- **Text that doesn't fit:** text of any length, such as a name, in a table, a column or another tight space, where the design document doesn't say. Does it wrap, is it cut with the whole text available, or does it scroll? What is never cut? And at which narrowest width is it checked, a list's scrollbar included? Take the width from the design document and what the app supports, not from the size a window happens to open at. The answer goes into the design document, through a criterion of the issue, so it is asked once per project.
- **Two sources pull apart:** the issue asks one thing, and an ADR, the glossary or the design document says another.
- **What is left out:** a case the issue seems to cover and won't, and which issue owns it.

A choice that the design document, an ADR or a standing answer (`docs/standing-answers.md`) already settles is not asked: follow it, and cite the rule. Don't guess at what a review might find.

## How to settle them

1. Take only the states this issue's data can be in. Read what the project already decided first (its design document, ADRs and similar screens), and propose that.
2. Propose an answer for each, and put the states and the choices to the user together as one list to accept or correct, never one question each, nor two lists.
3. Write each answer as an acceptance criterion a user or a caller could check: "While the months load, the chart's place shows a skeleton". Several states may share a criterion only when one check shows them all. A test that pins behaviour the change alters gets a criterion for the new behaviour that names it: "An order of 40.00 ships free (today's test 'an order under 50.00 pays shipping' changes with it)".
4. Under the criteria, write one line that says what was settled:

   `**States:** loading, empty, one failed, both failed, retry. Can't occur: a month turning over, since nothing here depends on the date.`

   With a choice, a second line follows: `**Choices:** AC-4 changes what "an order under 50.00 pays shipping" pins. Left out: refunds, #41. Settled before: amounts read as the design document's Numbers section says.` With none, there is no such line.

   When you write the issue without having put them to the user, write your proposals as the criteria and end the States line, and the Choices line if there is one, with `Proposed, not yet confirmed.` Take those words off once the user has confirmed them.

An issue that changes nothing a screen, an endpoint or a job does has no states to settle and gets no such criteria, though it may still hold a choice. Its line reads `**States:** none, no screen, endpoint or job changes.`

The sign-off's preflight warns when an issue has no filled-in `**States:**` line, or one nobody confirmed. By then the change is built: the sign-off reports the warning and goes on, and never writes the criteria itself.
