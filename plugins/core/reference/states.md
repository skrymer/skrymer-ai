# Settle the states before the build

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

## How to settle them

1. Take only the states this issue's data can be in. Read what the project already decided first (its design document, ADRs and similar screens), and propose that.
2. Propose an answer for each, and put them to the user together as one list to accept or correct, never one question each.
3. Write each answer as an acceptance criterion a user or a caller could check: "While the months load, the chart's place shows a skeleton". Several states may share a criterion only when one check shows them all.
4. Under the criteria, write one line that says what was settled:

   `**States:** loading, empty, one failed, both failed, retry. Can't occur: a month turning over, since nothing here depends on the date.`

   When you write the issue without having put them to the user, write your proposals as the criteria and end the line with `Proposed, not yet confirmed.` Take those words off once the user has confirmed them.

An issue that changes nothing a screen, an endpoint or a job does settles nothing and gets no such criteria. Its line reads `**States:** none, no screen, endpoint or job changes.`

The sign-off's preflight warns when an issue has no filled-in `**States:**` line, or one nobody confirmed. By then the change is built: the sign-off reports the warning and goes on, and never writes the criteria itself.
