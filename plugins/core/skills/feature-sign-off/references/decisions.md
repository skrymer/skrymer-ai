# Decisions the sign-off takes

A sign-off that waits for an answer can stand still for a day over a question whose recommended answer the user would have taken. So it takes the option it recommends, logs it, and goes on, and the user reviews the decisions together when the feature is done (ADR 0060).

## Which way to decide

1. **A ruling the user already gave** on the issue settles it: `RULED: "<their words>" — <what was done>`. A question they ruled on is never raised again: write it into the issue, its body or a comment (its body once anyone from outside the repo has commented), on a line of its own that starts `- **Ruling (<yyyy-mm-dd>):** <the question> "<their words>"`, which every later brief carries.
2. **A standing answer** in `docs/standing-answers.md` settles it: end the cell with ` — standing "<their words>"`, and list it in the decisions file, with `write` as below, under `## Settled by your standing answers`, `- <row id>: "<their words>" — <what was done>`. Only the user gives one. Never write or change one yourself, and never stretch one to a case its words don't cover.
3. **Otherwise take the option you recommend**, and prefer, in this order, the one that keeps to the acceptance criteria and recorded decisions, the one that is easiest to undo, and the smaller one.

**Read the finding again first**, as its agent wrote it in its transcript or report, and the code or source it cites. The pack's row is your summary, and it can leave out what makes one option a bad one. Then work out what each option ships compared with the default branch, by a run on both where reading doesn't settle it. An option that takes away something the default branch does right says so. This holds whether you decide or ask.

**You never ease your own tests.** An existing criterion is changed or dropped, and an existing test weakened, only on the user's words. Without them, take the option that keeps the criterion and the test. With them, write the criterion from their words, unmarked.

**The one exception is a source file at its limit**, once `sign-off.mjs check` passed on four changes of it since the first judge's brief. What is found after that, and would change that file, is left to a follow-up issue, so the sign-off ends:

- **A rare case is left, also where that breaks a criterion.** File the issue, and log the decision with `- **Left to:** #74`, and `- **Unmet:** AC-42.3` naming each criterion it leaves unmet, the third in issue 42's list here, whatever the issue calls it. The criterion stays as it is, and the PR names it.
- **An ordinary case**, one a user meets in normal use, is fixed. Log which it is and why it can't wait, and cite that decision in the check's `--why`. That works once for each file. Where a second one is broken, ask the user.
- **Where the last fix brought the fault in**, put the file back as it was before that fix. The check takes that without an answer.
- **A change that fixes nothing**, such as a merge of the default branch that conflicts there, needs the user's ruling too. Say in the question what the change is.

**A finding on criteria the user marked `[low]` is filed, not fixed**, when it breaks nothing a user meets in normal use. The plan lists those criteria.

- **Fix it, or justify it as any other**, when it breaks ordinary use, when a criterion with another level names the behaviour or none does, when the code is also used by such a criterion, and always when it is about security or lost data. So is a behaviour of a low criterion that the ledger calls MISSING, which the pack lint refuses to see filed: it is built, or gets the criterion's one test.
- **File one issue for the whole sign-off**, with each such finding in it, and each survivor `low-survivors.mjs` left out of triage, by its line. That issue asks for what is left, so it holds enough to act on.
- **Log each** with `- **Left to:** #74` and `- **Low:** AC-42.3`, naming the low criteria it is about, and end its row `DEFERRED: #74 — <what is left> — D-3`. The resolutions pass judges whether it may be left, and one it rejects is fixed.

For behaviour nothing defines, you may add a criterion. End it with `(decided by the agent, D-<n>)`, so nobody takes it for the user's. It can't justify a weakened test.

## When to stop instead

Only where going on can't be undone or isn't yours to decide. The question then says `Only you can answer this:` and why, in one of these lines, and a hook refuses any other while the sign-off runs:

- `it acts outside the repo or destroys data`, the tracker being no part of outside;
- `it weakens security or privacy`;
- `it goes against a criterion or a recorded decision, and no option keeps to it`;
- `the answers lead to different features`, so a wrong guess throws most of the work away;
- `a file at its limit still breaks an ordinary case`, and its one decision past the limit is used. Write their answer on the issue as a ruling, and give it to the check with `--ruling`;
- `you asked to decide this`, in words of the user's, never a handoff's own rule to stop and ask.

**A question opens with the finding, copied word for word between quotation marks from its agent's report**, since your own wording already leans one way. **Each option then says what it ships compared with the default branch**, the one that keeps things as they are included: `Remove the guard: an empty cart's total throws, where the default branch shows 0.`

A standing answer covers none of these. First do all the work that doesn't depend on the answer, then put every open question in one message, each with your recommendation, and pause as the sign-off's skill says.

## How to log one

Carry the decision out in a commit of its own, a fix red-first like any other. End its pack cell with its entry: `FIXED: <test> — red <log> — D-3`, or `DECIDED: <the option> — D-3` when nothing was fixed, or `DEFERRED: #74 — <what is left to it> — D-3` when a filed issue owns it (`owner/repo#74` or its URL for another repo's). A finding you dismiss for a reason the user could see otherwise, such as leaving it to another issue, is a decision too. `write` puts the entry in the feature's decisions file, whose path `node <scripts>/decisions.mjs path` prints for you to read. Never write to the file yourself: it is under `.git`, where Claude Code stops to ask the user. It outlasts the session, so a later round adds to it, its ids going on from the last:

```
node <scripts>/decisions.mjs write <<'END'
## D-3: May a cart hold more than 999 of one product?

- **Finding:** EX-12.4, break-it-tester: "a quantity of 100000 is accepted and the total overflows its box"
- **Decided:** a quantity above 999 is refused, with the message the lower limit already uses
- **Why:** the design document gives the box room for five digits
- **Other options:** accept any quantity and shrink the text (a buyer sees a total that is hard to read); leave it (the total is cut off)
- **Commit:** 1a2b3c4
- **Undo:** revert 1a2b3c4 and drop criterion AC-7
END
```

Each field is one line. To change a field, `write` the heading with that field alone. `decisions.mjs drop D-3` takes out an entry logged by mistake, while it isn't published.

Quote the finding as the judge gave it, never softened: the resolutions pass checks that. `Commit` is `none` when nothing changed.

Before the close, publish them as one issue, and link it from the PR:
`node <scripts>/decisions.mjs publish --title "<the feature>"`, with `--to <path>`, a new file beside the feature's issue, on a local tracker. A published entry stays in the file, what it decided stays as it was, and so do the user's words on it. It prints how many wait for review, which the report and the PR say. They are never called approved.

## When the user has looked

`/core:review-decisions` takes their answers, once the sign-off is over: words they give while it runs are a ruling, written on the issue. Where they settle a decision already published, end the cell with it, `RULED: "<their words>" — <what was done> — D-3`, and put the same words on its entry, then publish it again:

```
node <scripts>/decisions.mjs write --pack <pack> --issue <file> <<'END'
## D-3
- **Your answer:** "<their words>"
- **Outcome:** overturned
END
node <scripts>/decisions.mjs publish --pack <pack> --issue <file> --title "<the feature>"
```

`Outcome` is `kept` where they ask for no change to it.

Run the review, for answers already given, before a new sign-off of the feature changes anything.
