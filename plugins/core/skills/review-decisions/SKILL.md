---
name: review-decisions
description: Goes through the decisions a sign-off took itself with the user, writes down their answers, changes the ones they overturn test-first, and proposes a standing answer for a kind they have settled the same way in two features. Use when the user wants to review, answer, approve or overturn a feature's decisions, or names a "Decisions to review" issue or their comments on it.
---

# Review the decisions a sign-off took

A sign-off that would have waited for the user took the option it recommended and logged it (ADR 0060). Nothing it decided is approved until they have looked. `<scripts>` is `<base>/../../scripts`, `<base>` being the base directory given when this skill loads.

**While a sign-off runs in this checkout**, of this feature or another, only record: write their words down and publish them, as steps 3 and 4 say, or for the feature being signed off as step 2 says. Leave every change to a file of the repo, every commit and any switch of branch, steps 5 and 6 included, until the sign-off is over, and tell the user that they wait for it. The sign-off judges what is checked out here.

1. **Find the file.** `node <scripts>/decisions.mjs path --of <the decisions issue>` prints the feature's decisions file, `--of` taking the issue's link or number, or on a local tracker the path of the published file. Run it, and the commands below, from the project's folder. Read the file it prints, and change it only with `write`, which checks what you give it and changes only the lines you name:

   ```
   node <scripts>/decisions.mjs write --of <the decisions issue> <<'END'
   ## D-2
   - **Your answer:** "no, round it to even"
   - **Outcome:** overturned
   END
   ```

   A field given empty is taken off. Never write to the file yourself: it is under `.git`, where Claude Code stops to ask the user. Nor to the published one. With no issue named, take the one the PR or the report links. Read their comments on it: `gh issue view <n>; gh issue view <n> --comments`, or the local file. Only the user's own comments answer.

2. **Put to them what still waits**, in one message: each entry with no `Your answer`, its question, what was decided and why, the other options, and what undoing it takes. They answer all of them at once, or some. While a sign-off of the feature runs, wait with this: words they give then are a ruling on the issue.

3. **Write their words down.** `- **Your answer:** "<their words>"`, on the entry, only words they gave: silence, or a thumbs up on something else, answers nothing. When they change an answer they gave before, the new words go there and the old ones stay, on `- **Earlier answer:** "<their words>"`. Beside each answer goes what it makes of the decision: `- **Outcome:** overturned` when it asks for any change to what was decided, though the change isn't made yet, else `- **Outcome:** kept`. When their words don't say which, ask them. An answer an older release published without one keeps none, unless they say. A criterion they agree with loses its `(decided by the agent, D-<n>)`, as it is theirs now.

4. **Publish them:** `node <scripts>/decisions.mjs publish --of <the decisions issue>`, before any code changes. It prints how many still wait. If it says the issue was changed from another clone, do as it says: both copies are kept.

5. **Change what they overturn**, on a branch named after the feature's issue: test-first, by its undo or their other option, one commit for each, whatever else it needs. The entry stays as it is, with their words and `- **Overturned by:** <commit>`, and the file is published again.

   Where a standing answer had settled it, `write` that heading and the row's whole line as it stands, with `Overturned: "<their words>"` after it. Ask whether that answer still holds, and change it only as they say, on a branch of its own as in step 6.

6. **Propose a standing answer**, once their answers are in. After `git fetch -q origin`, `node <scripts>/decisions.mjs answered` lists every decision they answered, by feature, with the standing answers there are. Look for a kind of question they settled the same way in two or more features. For each, give in that one message:
   - the wording you propose, no wider than the cases it comes from;
   - those cases, each by feature and id;
   - what it would have settled without asking.

   Propose none for one case, for two settled differently, for what a standing answer already covers, or for anything the sign-off must stop for: an act outside the repo or one that destroys data, weaker security or privacy, going against a criterion or a recorded decision, or a choice that makes another feature. An entry whose `Standing answer` line reads `declined: …` counts only beside a case without that mark.

   - **They accept it, or reword it:** add `- <yyyy-mm-dd>: "<their words>"` to `docs/standing-answers.md`, on a branch from the default branch that holds nothing else, and tell them it counts once that is merged, since a sign-off reads only what the default branch holds. Their words are the wording they accepted or gave. Mark the cases `- **Standing answer:** added: "<the wording>"`.
   - **They decline:** mark the cases `- **Standing answer:** declined: "<the wording>"`.

   Then publish each decisions issue you marked. Add nothing without their yes.
