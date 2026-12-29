# A change with no issue

The acceptance ledger and the walk judge a change against its issue's criteria. With no issue, what the user asked for is checked by nothing. So where the plan says `no issue`, for a change to something a user sees, offer to file one. This is the only question of its kind, and only now: once a gate runs, the question hook refuses it.

**Look first.** Where the conversation, a handoff or a commit names the issue the change delivers, there is one: run the preflight and the plan again with `--issue`, and ask nothing.

**Ask once**, with AskUserQuestion, in one question that holds these words and the issue as you would file it:

> Should I file an issue for this change first?

- The issue says what the user asked for in their own words, quoted from this conversation or from what they wrote on the branch. Its criteria are what those words ask for and nothing more, one checklist item each under `## Acceptance criteria`. Never add one you think is missing, or one read off the code: the change would then be judged against itself.
- Where their words are gone, say so in the question and ask what the change is to do. Their answer is the issue.
- The options are to file it as shown, to file it with their changes, and to go on without one.

**On a yes**, publish it to the project's issue tracker as they approved it, and rename the branch so that it names it (`git branch -m <n>-<slug>`), unless it was pushed. Then begin again at the preflight, with `--issue <n>`, or its path on a local tracker. Every judge's brief takes that issue.

**On a no**, go on. The ledger comes back SKIPPED, and the report says that the change was judged against no criteria because the user wanted no issue.

**With nobody to answer**, in a run with no AskUserQuestion or one the user said to do without them, don't ask and don't file. Go on as on a no, and say in the report that an issue was not offered since nobody was there.
