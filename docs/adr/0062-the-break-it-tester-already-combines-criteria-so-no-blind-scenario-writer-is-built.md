# The break-it tester already combines criteria, so no blind scenario writer is built

Everything that judges whether a feature does what its issue asks has seen the code, or was written by the session that built it. So we asked whether anyone looks at several criteria used together, where each passes by itself, and whether an agent that sees only the issue would find what the others miss (#541).

## What the research says

- **Held-out tests that combine features find what visible ones don't.** In [SpecBench](https://arxiv.org/html/2605.21384v1), one agent's SQL database scored 100% on the visible suite and 35% on the hidden one.
- **Seeing faulty code weakens the tests written after it**, with each of five models, on Python unit tests ([On the risk of coding before testing](https://arxiv.org/html/2607.05139)).

Neither measures a workflow that already has a tester trying to break the change.

## The trial

Three arms wrote charters for the same six changes to small invented apps:

- **As now:** the break-it tester's shipped definition, with its driving and recording steps replaced by planning each charter with exact steps, values and the expected outcome.
- **Told to combine:** the same text and one more paragraph, to also write charters that use two or more criteria together.
- **Blind scenarios:** a writer that could read only the issue, the glossary and the states reference wrote at most three scenarios. Its run n was joined with run n of today's arm, since the tester would drive them beside its own charters.

In four apps every criterion passes alone and two fail together. The other two were meant to be correct. A script proved this for each app. A catch is a run with a charter that would show the defect and expects what the issue settles. Each arm ran each app five times on Opus 5.6, and a grader that wasn't told the arm judged each run. The margin was fixed before the first counted run: 8 more catches in 20, over at least three of the four apps.

| Arm | Catches | Clean passes | Charters a run | Seconds a run, one after the other | Tokens in | Tokens out |
| --- | --- | --- | --- | --- | --- | --- |
| As now | 20/20 | 5/10 | 14.3 | 65 | 113,770 | 7,647 |
| Told to combine | 20/20 | 9/10 | 14.4 | 61 | 116,724 | 7,176 |
| Blind scenarios, beside as now | 20/20 | 5/10 | 17.2 | 79 | 163,821 | 9,209 |

Every arm caught the defect in every app, 5 of 5. No run was invalid. A second reader on a stronger model, not shown the grades, judged 18 of the 90 runs and agreed on 17. The one it saw otherwise was on a clean app.

- **Today's tester aims there first.** In all 20 runs its first charter already showed the defect.
- **The blind writer caught all 20 by itself**, with three scenarios a run. So the idea works, but it adds nothing to a tester that catches the same.

## Decision

- **Nothing is built.** The sign-off and its agents stay as they are, with no new agent and no added instruction.
- **Criteria aren't combined in the issue before the build either.** That would cost nothing at the sign-off, but it would lengthen every issue against a miss we haven't seen.
- **An escaped bug reopens this.** When a bug that needed two criteria together is marked as escaped from `verify` ([0061](0061-a-comment-on-a-bug-names-the-feature-it-escaped-from-and-the-gate-that-should-have-caught-it.md)), it is the case this trial lacked. The trial can then be run again on changes like it.

## Limits

- **The cases couldn't show a gain.** With today's arm above 12 of 20, no arm could win. The trial shows that the tester aims at such bugs in a change of 15 to 35 lines. It doesn't show that it does in a large one, where the diff holds more to look at, nor that a blind writer wouldn't help there.
- **No charter was driven.** The eval sandbox runs no browser. One run of the arm told to combine did call the app's code, after it had written its charters. A good charter can still be driven badly, and a tester that must drive its charters may write fewer than 14. It may also meet a bug by chance while driving, which no arm could here. The clean apps mostly test the blind writer for the same reason: a tester's false finding would show when it drives.
- **The clean passes say little.** Every failure is on one app, the shift swap, where the issue says "the worker can keep a shift they offered" and nobody signs in, so anyone can keep it. Testers held that against the issue, and they had a point: the app wasn't as clean as meant. Today's arm and the one told to combine wrote much the same charters there, and the grader called some of them against the issue in one arm and unsettled by it in the other. So 9 against 5 is the grader's doing, and no reason to add the instruction.
- **The writer was blind and also told to combine**, so its result doesn't tell the two apart. The grader wasn't told the arm, but a scenario reads differently from a charter.
- **The apps weren't equally hard.** In the discount app the outcome rests on one word, "pays". The issues of the booking and the class app state the combined rule in a sentence of their own, which makes theirs easier to aim at.
- **Each charter had to quote the line of the issue its outcome rests on**, in every arm. The shipped tester quotes one only for what fails.

The apps, the prompts and the script that ran and scored them were taken out again before the merge, since nothing runs them now. They are in [the commit the counted runs used](https://github.com/skrymer/skrymer-ai/tree/f51d3e2152fe287ffff123b50e4b2e4662447a62/scripts/evals/charter-trial).
