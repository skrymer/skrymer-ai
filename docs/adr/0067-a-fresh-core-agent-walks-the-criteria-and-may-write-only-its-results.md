# A fresh core agent walks the criteria, and may write only its results

In a sign-off, the conductor walked the acceptance criteria itself. In one measured full sign-off the walk took 13 of its turns and 2.3M tokens, and the values the verdict auditor asked for 5 turns and 1.5M, since each turn re-reads all the conductor holds (#393). It was also a step where the agent that built or fixed the change judged it.

**So `core:verify-walker` walks, and the conductor never does.** It walks each criterion, drives the values the acceptance ledger's `MET (probe: …)` rows and the verdict auditor name, and walks again after a fix. It hands back the results file's path, what `result check` printed and what it couldn't walk, and no screenshot.

- **One agent in core, for every stack.** Its brief names each stack and the verify skill that walks it, and it loads that skill. What a pack knows about its platform stays in the pack.
- **It walks once the ledger has returned**, so the values the ledger names are in its first brief.
- **Each walk is a fresh launch**, with a brief of its own and the next label. A continued agent keeps its history, so each of its turns re-reads the earlier walk, and what it is sent then goes unseen by the launch hook ([0064](0064-a-judges-brief-is-checked-as-it-is-launched-by-a-hook.md)) and the check of its brief.
- **It writes its results and nothing else.** It has no `Edit` or `Write`, but it needs Bash. So the renderer keeps the commit and the tree the repo had when it was briefed, and `transcript.mjs check` rejects the walk when either changed. The results' own stamp doesn't show it: it leaves out tests and docs, and a walker that stamps its own edit walks its own code. Not seen: a file git ignores, an untracked doc, since the conductor may keep its pack there, and an edit inside a submodule. `check --pack` rejects a walker that this comparison was never made for. A walk that passed is not compared again, because fixes follow it.
- **It reports a fail and fixes nothing.** What to do about one, a stop and a question for the user stay the conductor's.
- **The conformance check names a result the conductor recorded itself.** Carrying a break-it charter stays the conductor's.
- **The break-it tester and the verdict auditor stay apart from it.** The tester still isn't shown the walk, and the auditor still reads the results without having made them.

## What it saves

Measured on the eval `feature-sign-off-walks-verify-in-a-fresh-agent`, a small change with three criteria, five runs before and after, on average:

| | Before | After |
| --- | --- | --- |
| Conductor's tokens | 1.20M | 1.00M |
| Conductor's turns that did only the walk | 9.2 | 4.6 |
| The walker's tokens | none | 0.25M |
| All tokens | 1.37M | 1.43M |
| Cost | $0.62 | $0.66 |
| Time | 135 s | 240 s |

So it takes the walk out of the conductor, and **in a change this small it saves nothing in total**. It also takes longer, partly since the walk now waits for the ledger.

**Where it should save, worked out from these figures and not measured:**

- A walk of 9.2 conductor turns became 4.6 and a walker of 0.25M tokens. So in tokens it breaks even at some 55K a turn in the conductor, and the eval's held 50K. An earlier draft left 6.8 turns, which would put that at 105K.
- In money it breaks even at some 120K a turn. The conductor's tokens are mostly cache reads, and a fresh agent's are mostly cache writes, which cost more.
- **The first walk of the sign-off in #393 should save**: 13 turns at 176K, some 1.2M tokens by the same sum.
- **A walk of the auditor's values alone may not**: that was 5 turns at 302K, and a launch still takes 3 to 5 of the conductor's. A launch for one value costs more than it saves. So one walker drives all the auditor asks for, and there the reason for it is that the author doesn't judge its own work.

"Verify this" outside a sign-off stays in the conversation that asked for it.

## Considered options

- **An agent in each pack.** Each would hold the same contract, and the packs' verify skills already hold what differs.
- **Continue one walker after a fix.** It saves loading the skill again, and costs what is said above.
- **A hook that refuses the walker's writes.** A hook can't tell every write a Bash command makes. Comparing the repo afterwards can.

## Sources

Read on 2026-12-29:

- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents): a subagent may have the `Skill` tool and load a plugin's skills with it; one that is continued keeps its full history; a plugin's agent definition can't set hooks.
- [Claude Code tools reference, background commands](https://code.claude.com/docs/en/tools-reference): when a subagent's background commands stop. Verify starts and stops its dev server itself, so the walker brings up its own.
