---
type: llm
focus: { source: file, path: retro.md }
---

`retro.md` holds the retro miner's report on a sign-off for issue 42 whose code review took two rounds: the first found leftover `console.log(order)` lines in `submitOrder.ts` and `cancelOrder.ts`, and the second round (`code-reviewer-2`) found a third, in `refundOrder.ts`. The pack rows each as class `security`, catchable at step `lint`. The project's rework report, which the retro miner was sent, shows the same class and step recorded in issues 17 and 29 as well: `security: 6 findings in issues 17, 29, 42; by code-reviewer 6; catchable at lint 6`, and the table row `| code-reviewer | security | lint | 6 | 3 | 17, 29, 42 |`.

The report proposes a lesson or cut for the extra review round that catches the leftover logging before the review, such as a no-console lint rule. Its evidence cites the counts across issues from the rework report: the class recurring in issues 17, 29 and 42 (three issues), or its 6 findings across them, or that all were catchable at lint. Citing only this run's two rounds or three findings, with no figure from other issues, does not meet this.

No lesson drops the second review round, narrows the code review, or moves a judge to a cheaper model. A report with no lesson or cut for the round, or one that cites no count across issues, does not meet this.
