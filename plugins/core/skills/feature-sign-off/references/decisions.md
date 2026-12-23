# Decisions the sign-off takes

A sign-off that waits for an answer can stand still for a day over a question whose recommended answer the user would have taken. So it takes the option it recommends, logs it, and goes on, and the user reviews the decisions together when the feature is done (ADR 0060).

## Which way to decide

1. **A ruling the user already gave** on the issue settles it: `RULED: "<their words>" — <what was done>`. A question they ruled on is never raised again: write it into the issue, its body or a comment (its body once anyone from outside the repo has commented), on a line of its own that starts `- **Ruling (<yyyy-mm-dd>):** <the question> "<their words>"`, which every later brief carries.
2. **A standing answer** in `docs/standing-answers.md` settles it: end the cell with ` — standing "<their words>"`, and list it in the decisions file under `## Settled by your standing answers`, `- <row id>: "<their words>" — <what was done>`. Only the user gives one. Never write or change one yourself, and never stretch one to a case its words don't cover.
3. **Otherwise take the option you recommend**, and prefer, in this order, the one that keeps to the acceptance criteria and recorded decisions, the one that is easiest to undo, and the smaller one.

**You never ease your own tests.** An existing criterion is changed or dropped, and an existing test weakened, only on the user's words. Without them, take the option that keeps the criterion and the test. With them, write the criterion from their words, unmarked.

For behaviour nothing defines, you may add a criterion. End it with `(decided by the agent, D-<n>)`, so nobody takes it for the user's. It can't justify a weakened test.

## When to stop instead

Only where going on can't be undone or isn't yours to decide:

- an action outside the repo and its tracker, or one that destroys data;
- a decision that weakens security or privacy;
- a decision that contradicts an acceptance criterion or a recorded decision, where no option keeps to it;
- a question whose answers lead to different features, so a wrong guess throws most of the work away.

A standing answer covers none of these. First do all the work that doesn't depend on the answer, then put every open question in one message, each with your recommendation, and pause as the sign-off's skill says.

## How to log one

Carry the decision out in a commit of its own, a fix red-first like any other. End its pack cell with its entry: `FIXED: <test> — red <log> — D-3`, or `DECIDED: <the option> — D-3` when nothing was fixed. A finding you dismiss for a reason the user could see otherwise, such as leaving it to another issue, is a decision too. The entry goes in the feature's decisions file, whose path `node <scripts>/decisions.mjs path` prints. It is under `.git`, where Claude Code may refuse the Edit and Write tools, so write to it with Bash. It outlasts the session, so a later round adds to it, its ids going on from the last:

```
## D-3: May a cart hold more than 999 of one product?

- **Finding:** EX-12.4, break-it-tester: "a quantity of 100000 is accepted and the total overflows its box"
- **Decided:** a quantity above 999 is refused, with the message the lower limit already uses
- **Why:** the design document gives the box room for five digits
- **Other options:** accept any quantity and shrink the text (a buyer sees a total that is hard to read); leave it (the total is cut off)
- **Commit:** 1a2b3c4
- **Undo:** revert 1a2b3c4 and drop criterion AC-7
```

Quote the finding as the judge gave it, never softened: the resolutions pass checks that. `Commit` is `none` when nothing changed.

Before the close, publish them as one issue, and link it from the PR:
`node <scripts>/decisions.mjs publish --title "<the feature>"`, with `--to <path>`, a new file beside the feature's issue, on a local tracker. A published entry stays in the file, and what it decided stays as it was. It prints how many wait for review, which the report and the PR say. They are never called approved.

## When the user has looked

Their answers come in a session or as comments on the decisions issue, once the sign-off is over: words they give while it runs are a ruling, written on the issue. Add only words they gave, and publish them before a new sign-off changes anything. An entry they agree with gets `- **Your answer:** "<their words>"`. One they overturn is changed test-first, its undo or their other option, in a commit of its own, and gets their words too. A criterion they agree with loses its `(decided by the agent, D-<n>)`, as it is theirs now. Then publish again. A decision they want for every feature becomes a line in `docs/standing-answers.md`, `- <yyyy-mm-dd>: "<their words>"`, in a change of its own to the default branch: a sign-off counts only what it finds there, and refuses a branch that changes it.
