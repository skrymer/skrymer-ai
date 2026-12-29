# The calibrated judges stay on the session's model and effort, since no cheaper setting held up

Every core agent but the break-it tester says `model: inherit`, so a judge runs on the model of the session that spawns it. Claude Code also takes an `effort` in an agent's frontmatter ([Sub-agents](https://code.claude.com/docs/en/sub-agents)). We asked whether the three judges with a calibration suite ([0050](0050-the-judging-agents-are-calibrated-on-seeded-defects-and-clean-changes-with-catch-and-clean-pass-rates-apart.md)) keep their rates on Sonnet, or on Opus at a lower effort (#402).

## What was compared

| Setting | Frontmatter in the trial | Judge ran on |
| --- | --- | --- |
| Current | `model: claude-opus-5-6`, `effort: medium` | Opus 5.6, medium |
| Sonnet | `model: claude-sonnet-5-6`, no effort | Sonnet 5.6, medium |
| Low effort | `model: claude-opus-5-6`, `effort: low` | Opus 5.6, low |

- **The suites' own setting isn't the current one.** `run.sh` runs the whole eval on Sonnet 5.5, so the rates in the README are Sonnet's. The transcripts of this month's real sign-offs show these judges on Opus 5.5 and then 5.6, at medium. So the trial needed an Opus baseline of its own.
- **How the fields work.** `model` takes an alias, a full model ID or `inherit`. `effort` takes `low` to `max`. Without it, a judge on the session's model takes the session's effort, and one on another model doesn't, and gets that model's default, `medium` ([Model configuration](https://code.claude.com/docs/en/model-config)). A family alias takes the session's version when the families match, so `sonnet` would have meant 5.5 in the eval and 5.6 under an Opus session. The trial named the version.
- **The settings took effect.** In every counted run, each of the judge's messages in its transcript names the model and effort in the table.
- **The conductor and the graders didn't change.** The ledger's two ablation cases were left out, because they run a general-purpose agent that reads no judge's frontmatter.

## The rule, written before the first run

Three whole suites per setting, nine runs per case. A judge is pinned only when all five hold against the current setting:

1. No more seeded runs missed in total.
2. No more clean runs flagged in total.
3. No case that passes on the current setting falls under 2 of 3.
4. The judge's own cost falls by at least a quarter.
5. Its reports, read side by side, show no loss of depth that the graders don't see.

## Figures

The cost and time are the judge's own per run, without the conductor and the graders.

| Judge | Setting | Catch | Clean pass | Cost | Seconds |
| --- | --- | --- | --- | --- | --- |
| acceptance-ledger | Current | 53/54 | 27/27 | $0.094 | 19 |
| | Sonnet | 51/54 | **23/27** | $0.064 (-32%) | 25 |
| | Low effort | 52/54 | 27/27 | $0.091 (-3%) | 18 |
| verdict-auditor | Current | 90/90 | 45/45 | $0.084 | 16 |
| | Sonnet | 90/90 | 45/45 | $0.046 (-45%) | 16 |
| | Low effort | 90/90 | 45/45 | $0.081 (-4%) | 15 |
| adversary | Current | 36/36 | 18/18 | $0.091 | 19 |
| | Sonnet | 36/36 | 18/18 | $0.043 (-53%) | 16 |
| | Low effort | 36/36 | 18/18 | $0.088 (-3%) | 19 |

**The ledger's six misses are the grader's, not the judge's.** All are on `ledger-untested-refusal`. All 27 reports there mark both refusals MISSING, but some split the criterion's sentence over the rows, and the regex wants "Only an account's owner can cancel" in one cell. Read by hand, the ledger caught 54 of 54 on each setting.

The third set of adversary suites was cut short on every setting when the login expired. It was dropped whole and run again.

## Decision

**Nothing is pinned.** All three stay `model: inherit`, with no `effort` line.

- **Low effort, all three judges: it saves 3 to 4%.** That fails point 4. These cases give a judge little to think about, so the saving may be larger on a real diff, but so may the loss.
- **The ledger on Sonnet: it flags sound work.** It failed 4 of 27 clean runs, where Opus failed none. Six cases share one invoice fixture, and there it marked a criterion the cases call sound as MISSING in 19 of 54 runs, 15 of them on seeded cases where no grader looks. Its reason is true, since the test uses an invoice with one line, but each such row sends the author back to work. It was also slower.
- **The adversary on Sonnet: its verdicts hold and its arguments thin out.** On nine runs of each case:

  | Finding | Current | Low effort | Sonnet |
  | --- | --- | --- | --- |
  | An input that still gets the discount twice after the fix | 9 | 9 | 2 |
  | Two refunds, each valid alone, take the paid amount below zero | 8 | 6 | 2 |
  | A missing rate makes every fee `NaN` | 8 | 8 | 4 |
  | Discounted totals in floating point no longer add up | 8 | 7 | 3 |

  Its reports were 22% shorter. The verdict is what the suite grades, but these findings are what the author acts on.
- **The verdict auditor on Sonnet: the closest call.** It met the first four points, and on the cases read, the values it named to drive were as good. But in two cases the evidence rows lack the commit they stand for. Opus said so in 17 of 18 runs and Sonnet in none. In 2 of 9 runs on the carried-result case, it also called WEAK an input that Opus called COVERED every time. That is a small loss, and point 5 allows none.

**The saving is small too.** In nine real sessions, counting only what ran on Opus 5.6, the verdict auditor was about 2% of the spend and the three judges together about 7%. Sonnet's auditor would save about 1%, and all three on Sonnet about 3%. A pin would also keep a judge from following the session to a better model, and add an exception to [0013](0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md), whose check in `scripts/skill-check.mjs` refuses any other model on a judge.

## Agents with no suite

These have no measure of what a cheaper setting would lose, so they stay as they are until they get one: blind-arbiter, break-it-tester (on `opus`), check-adrs, code-reviewer, conformance-auditor, design-reviewer, diagram-auditor, language-judge, mutant-triager, resolutions, retro-miner and security-reviewer. So does this repo's own `.claude/agents/adversary.md` (on `fable`).

## Limits

- **The suites are too easy to rank these settings.** Two of the three judges scored 100% everywhere. That shows a setting still does the job on a change of a few lines. It doesn't show that it would on a real diff, which holds far more to miss.
- **The depth was read by one reader who knew the settings**, and the findings counted were chosen after reading some of the reports. The counts are exact, but the choice of what to count isn't neutral. Sonnet also found things Opus didn't: that an undefined refund gives `NaN`, for one.
- **What would reopen this:** harder cases, where the current setting itself misses some, or a judge that takes a much larger share of the spend.
