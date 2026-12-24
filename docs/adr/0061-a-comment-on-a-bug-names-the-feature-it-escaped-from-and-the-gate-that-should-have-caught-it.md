# A comment on a bug names the feature it escaped from and the gate that should have caught it

[ADR 0060](0060-the-sign-off-judges-once-in-one-batch-sizes-itself-to-the-change-and-stops-after-two-rounds.md) made the sign-off do less: two rounds, one sweep, fewer gates for a small change. The rework report shows what that saves. Nothing showed what it costs, since no bug was linked to the feature it came from (#533).

## What the practice says

- **The Linux kernel** has a bug's fix name the commit that brought the bug in, with a `Fixes:` tag. It is "used to make it easy to determine where an issue originated" ([Submitting patches](https://docs.kernel.org/process/submitting-patches.html)).
- **Datadog's change failure rate** matches a rollback or a revert to the deployment that caused the failure by an identifier the two share, such as a commit. For a hotfix it takes the deployment just before ([Change failure detection](https://docs.datadoghq.com/delivery_performance/dora_metrics/change_failure_detection/)).

We take the link somebody made. Taking the feature signed off just before would blame the newest one for an older one's bug.

## Decision

- **A comment on the bug holds the link**, on a line of its own: `**Escaped from:** #<issue>, <gate>`, or `**Escaped from:** unknown` when the history doesn't show the feature. `escaped-bugs.mjs mark` writes it, so its form and its gate are checked before it is posted.
- **The gate is one of a fixed list** in that script: the judging agents by the names the rework report counts gates by, `check`, `test-weakening`, `verify`, and `none` for a bug no gate could have caught. Without `none`, every bug would read as a gate's miss.
- **Triage writes it** once the bug is confirmed, as it has just read the code at fault. **The sign-off of the fix corrects it**, as the gate is only sure once the fix is known. The newest line stands.
- **Only a comment of the repo's owner, a member or a collaborator counts.** Anyone may comment on a public repo, or write an issue's body.
- **The rework report counts them**, by feature and gate, beside the date of the feature's last sign-off, since an older one has had longer to collect them. A bug of a branch that names several issues shows under each and counts once in the total. One closed as not planned or as a duplicate is left out.
- **The report says what it doesn't know:** the bugs filed since the first recorded sign-off with no line, those that read unknown, a line it can't place, and a listing cut at its limit. That is the check on the rule: a bug triaged without a line shows there, beside those nobody has triaged yet. When the tracker can't be read, it says why and prints everything else.

## Options weighed

- **Take the feature from the bug's text or the files its fix changes.** The file a bug is fixed in was often changed by several features, so this would name the wrong one without saying so.
- **A label for each gate.** It can't name the feature, and every project would need the labels made.
- **Refuse to end a bugfix's sign-off with no line.** The sign-off would then need the tracker to finish. The report's count of unmarked bugs shows the gap without stopping anything.
- **The same on a local tracker.** Its issue numbers restart in each feature's folder, so a number names no feature. The bugs read as unavailable there.

## Consequences

- A count is only as good as the triage. A feature with no escaped bugs may have none that anybody found yet.
- `rework.mjs` now asks the tracker, so it takes a moment longer, and its bugs are missing without a network.
- The gate is a judgement, by an agent, of what another should have seen. The rate of `unknown` and `none` shows how far to trust it.
