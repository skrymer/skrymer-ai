# Settle the states and choices before the build

An issue that adds or changes a screen, an endpoint, a job or a rule over data has more states than its happy path. Each one nobody settled comes up in the sign-off, one finding at a time ([ADR 0060](https://github.com/skrymer/skrymer-ai/blob/main/docs/adr/0060-the-sign-off-judges-once-in-one-batch-sizes-itself-to-the-change-and-stops-after-two-rounds.md)). So they are settled with the user first, and written as acceptance criteria.

## The states

**A screen**, for the data it reads and the actions it offers:

- **Loading:** what shows on the first load, and whether earlier data stays during a re-read.
- **Empty:** what shows when there is nothing yet, and when a filter matches nothing.
- **One request failed:** what still shows, and where the error does. Only with more than one request.
- **Every request failed:** one message or several.
- **Retry:** what offers it, and which requests it reads again.
- **An action pending:** what the user can do meanwhile, whether they can close or leave what they started it from, and where a failure then shows.
- **An action refused or failed:** what is kept of what they entered, and whether a retry could help. What shows when it was already done elsewhere, such as in another window.
- **After an action:** what is read again, and what shows when the action worked and that read fails.

**An endpoint or a job**, for its input and what it reads:

- **The first and last valid value** of each range, length or date, and whether each is included.
- **A value outside them, or one that doesn't parse:** the refusal and its reason.
- **Nothing found:** an empty list, or a not-found.
- **The same request twice**, where it writes.

**Either**, where it depends on the date: the day, month or year turning over while it is open or running, and whose time zone decides.

**A rule over data** is a parser, a match, a merge of two sets, or a calculation whose result depends on how its rows follow or relate to each other, such as a running balance. A form, a lookup, a filter, a plain sum or a rule with a handful of cases isn't one, and a plan without such a rule says nothing of it. For the data this rule can get:

- **Order:** the rows come in another order, or in none.
- **Repeats:** two rows look the same. When do two count as the same?
- **Overlap and parts:** the input shares some rows with what is held, or starts or ends partway through a period.
- **Late arrivals:** something older comes after something newer, such as the first version of a file after its correction, or a second match after the first was used.
- **Little or nothing:** no rows, one row, everything in one period, amounts that come to zero.
- **What is stored already:** whether the rule applies to data from before the change, and what happens to data that breaks it.
- **After a wrong one:** an input that parsed and was taken in turns out wrong. What does it do to the right ones that follow, if anything, and how does the user put it right?
- **Which mistake is worse:** where the rule can't be sure, which of its two mistakes it may make and which it never may, and the rare cases it may get wrong.

Repeats and overlap each get an example, with whole rows as this plan's data has them, never a letter or a range, in three parts: what is held, what comes in, and what is held after. For a room's bookings: "Held: Ann 9:00 to 10:00. Comes in: Bo 9:30 to 10:30. After: Ann's alone, and Bo's is refused with Ann's time." So does any other answer about rows that words leave open.

Say in one plain sentence which mistake is worse and why, from the harm each does here, and check that the other answers fit it. It decides the rare case found later, so it becomes a criterion, or a line on what is left out. Stop at these kinds: finding every combination is a random test's work.

## The choices

Any issue may also raise choices that would otherwise wait for the sign-off. Take only one whose answer a user or a caller would notice, and that has more than one sensible answer. How the code is arranged, such as what a refactor moves, is yours to decide, so a refactor has none. Look for these:

- **Behaviour that changes:** what the change does differently from today, and each existing test that pins the old behaviour. Search the tests for it.
- **How something new reads:** an amount, a date, a unit or a label, where the design document doesn't say.
- **Text that doesn't fit:** text of any length, such as a name, in a table, a column or another tight space, where the design document doesn't say. Does it wrap, is it cut with the whole text available, or does it scroll? What is never cut? And at which narrowest width is it checked, a list's scrollbar included? Take the width from the design document and what the app supports, not from the size a window happens to open at. The answer goes into the design document, through a criterion of the issue, so it is asked once per project.
- **Two sources pull apart:** the issue asks one thing, and an ADR, the glossary or the design document says another.
- **What is left out:** a case the issue seems to cover and won't, and which issue owns it.

A choice that the design document, an ADR or a standing answer (`docs/standing-answers.md`) already settles is not asked: follow it, and cite the rule. Don't guess at what a review might find.

## What matters most

Each criterion has a level: what it costs the user when it is wrong, not how hard it is to build. It decides how much checking the sign-off gives the change. A script reads it from a mark right after the checkbox:

- `- [ ] [important] …`: wrong or lost data, money, who may see or do something, or harm that can't be undone. One is enough for the full sign-off, however small the change.
- `- [ ] [low] …`: looks or convenience, where a fault is seen at once and easily put right. When every criterion is low, a long change can still get the small sign-off.
- No mark: normal, which most are.

Recommend them so:

- **Name each criterion you would mark, with the reason in a few words**, in the list of states and choices: "Important: a row imported twice is added once (wrong balances)". The rest are normal, and need no word. An issue may well have none to mark. Where there is no such list, the marks are one question of their own.
- **`[low]` skips checks, so it is the user's to give.** Never write one they haven't confirmed, also when you write the issue without asking: leave that criterion unmarked, and say in the States or Choices line that it could be low. `[important]` you may write.
- **When more than half would be important, none stands out.** Recommend the mark only for those that do lasting harm when wrong, and name in the list the others you left at normal.
- **Split by level.** When criteria of different levels could ship apart, recommend an issue for each: the import in one, the drawing beside it in another. The small one is then checked as a small one. Say so in the same list, not as a question ahead of it, and also when they spoke of one issue: they may not know what the split saves. Never split off what a user couldn't get without the rest, nor what the rest isn't safe without, such as an import's refusal of a bad file, nor one case of a rule over data from the others.

## How to settle them

1. Take only the states this issue's data can be in. Where there is a rule over data, say why one of its kinds can't occur. Read what the project already decided first (its design document, ADRs and similar screens), and propose that.
2. Propose an answer for each, and put the states, the choices and the levels to the user together as one list to accept or correct, never one question each, nor two lists. That holds for an answer others depend on too, such as when two rows count as the same: propose it in the list, and don't ask it ahead.
3. Write each answer as an acceptance criterion a user or a caller could check: "While the months load, the chart's place shows a skeleton". Several states may share a criterion only when one check shows them all. A test that pins behaviour the change alters gets a criterion for the new behaviour that names it: "An order of 40.00 ships free (today's test 'an order under 50.00 pays shipping' changes with it)".
4. Under the criteria, write one line that says what was settled:

   `**States:** loading, empty, one failed, both failed, retry. Can't occur: a month turning over, since nothing here depends on the date.`

   A rule over data names its cases there too: `**States:** order, repeats, overlap, late arrivals, no rows, rows held from before, after a wrong file, which mistake is worse.`

   With a choice, a second line follows: `**Choices:** AC-4 changes what "an order under 50.00 pays shipping" pins. Left out: refunds, #41. Settled before: amounts read as the design document's Numbers section says.` With none, there is no such line.

   When you write the issue without having put them to the user, write your proposals as the criteria and end the States line, and the Choices line if there is one, with `Proposed, not yet confirmed.` Take those words off once the user has confirmed them.

An issue that changes nothing a screen, an endpoint, a job or a rule over data does has no states to settle and gets no such criteria, though it may still hold a choice. Its line reads `**States:** none, no screen, endpoint, job or rule over data changes.`

On a branch that names a GitHub issue without a filled-in `**States:**` line, the first write to a TDD-gated file is refused, once. The sign-off's preflight warns of the same, and of a line nobody confirmed. By then the change is built: the sign-off reports the warning and goes on, and never writes the criteria itself.
