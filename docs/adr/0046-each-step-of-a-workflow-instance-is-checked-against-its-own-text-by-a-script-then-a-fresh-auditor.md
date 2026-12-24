# Each step of a workflow instance is checked against its own text, by a script, then a fresh auditor

Nothing checked that each step of the workflow did what its own text says (#331). `transcript.mjs check` covered briefs and agent types, and only for the sign-off's judges. The retro looks for lessons and costs, not conformance ([ADR 0043](0043-every-session-on-an-issue-is-recorded-in-a-ledger-and-the-workflow-logs-its-events-beside-it.md)). So a step could run but skip part of its contract, run out of order, or write a gated file through Bash, and nothing saw it unless a later gate happened to trip over it.

## Decision

**Each step's contract is its own text**: its skill's SKILL.md or its agent definition, with their numbered steps, musts and outputs. There is no second spec to drift from them, so a deviation is either the run's fault or the text's.

**A script checks the mechanical rules first, then a fresh, read-only conformance auditor judges the rest.** Both read the whole workflow instance of the issue, every session its ledger records (shaping, planning, the TDD loop, handoffs and the sign-off), through the same discovery the instance summary uses (`discover` in `transcript.mjs`), so the two never disagree on what the instance holds.

### The script: `transcript.mjs conform --issue <n>` (or `--instance`)

It prints what it checked and each deviation, numbered, each with its evidence: the transcript, tool call or event it rests on. It reports and never blocks: it exits 0 with deviations, so a push that passed its gates is never held back.

1. **Order and presence.** Once the sign-off started (its first Skill call or slash command, as the instance summary finds it), its preflight ([ADR 0042](0042-what-the-workflow-needs-is-checked-at-session-start-and-before-the-sign-off-spends-anything.md)) and its plan ran, every gate the plan selected and every step of the fixed core ran, and each ran no earlier than a step core orders before it. A step's place is its first occurrence: a preflight, plan or test weakening event ([ADR 0048](0048-the-sign-off-lists-every-existing-test-a-branch-weakened-and-each-is-restored-or-justified-by-a-criterion.md)), a Skill call (`simplify`, `mutation-test`, `verify`, and the sign-off's two phase skills, `sign-off-judging` before the test weakening check and `sign-off-close` after verify, which run in every sign-off), or a judge's launch. So a gate's re-run after the fixes, which core asks for, is no deviation, and the judging message's agents, which share one place, may launch in any order. A step run before the sign-off started, such as a preflight run by hand while building, doesn't count. The retro runs after this check, so a retro not yet run is pending, not missing.
2. **Briefs and agent types**, for every subagent of the instance, not only the sign-off's: one launched as a core judge (any agent with a brief template, the mutant triagers and the break-it tester included) was sent a brief the renderer printed for that agent. The brief event now records the SHA-256 of the brief as printed, less its final newlines, so a brief sent before a later render saved over its file still matches; the saved file is matched too. A fork that ran in the sign-off is a deviation, and so is an agent of another type sent a judge's rendered brief.
3. **Required artifacts.** The ledger; the verify results, through `verify-result.mjs check` (with `--explore` once charters were registered or a break-it tester ran), whenever a walk-through stamped them or the plan selected verify; the resolutions pack through `pack-lint.mjs`, which also holds each FIXED cell to its recorded red, given `--pack`, and the issue's saved text, given `--issue-file`, without which what the lint reads there is "not checked" (#426); and the retro miner's report, once it ran. A check that can't run (no pack at the path, a script's crash) is "not checked", with why, never a deviation; and a selected verify that never ran is the first rule's deviation alone.
4. **Skills before edits.** Each Write and Edit of a TDD-gated file left a TDD gate decision for that file, and of a file the project's skill rules cover a skill gate decision, in the event log just after the call. A Write or Edit that failed wrote nothing, so it needs none. Each Bash command is read through the gated-write guard's own detection and per-checkout config (`offendingPaths`, `gatedFor`), so a command run in a worktree is judged by that worktree's roots: a redirect, `tee`, an in-place edit, a heredoc, a copy or an inline script onto a gated file is a deviation, unless the guard refused it or the user rejected it at the permission prompt.

Options weighed for rule 1:

- **A process model and alignments.** Process mining's conformance checking replays an event log on a model, by token replay or by alignments, which map each trace to the closest path the model allows and price each deviation ([Carmona, van Dongen and Weidlich, *Conformance Checking: Foundations, Milestones and Challenges*](https://link.springer.com/chapter/10.1007/978-3-031-08848-3_5); [Berti and van der Aalst, *A Novel Token-Based Replay Technique to Speed Up Conformance Checking*](https://arxiv.org/abs/2007.14237)). It needs a model of the whole workflow, a second spec beside the skills' text that would drift from it.
- **Rule checking, chosen.** The same literature's third kind of artefact extracts constraints from the model's behaviour and checks each trace against them, which is what core's fixed order already is: a precedence per pair of steps and a presence per selected gate. A rule per constraint names the step that broke it, which the auditor and the retro need, where a fitness score would not.

### The auditor: `core:conformance-auditor`

A plugin agent definition, read-only, with its own brief template rendered by `brief.mjs`, as every judge is ([ADR 0013](0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md), [ADR 0014](0014-scripts-do-the-sign-offs-bookkeeping-and-agents-its-judging.md)). It judges what the script can't: whether each step did its own numbered steps, musts and outputs, from the step's text, each session's steps on the issue (`transcript.mjs session`, which keeps only its lines on the issue's branch and drops lines copied from another transcript, as the instance summary does) and the transcript reports (`transcript.mjs <transcript>`), never the raw JSONL. It takes the script's output as settled, and reports each further deviation with the transcript evidence and the step of the text it broke, or none. The renderer fills its brief's path to core's scripts, since an agent can't know where its plugin is installed, and the script lists each session for it. Its report goes to the retro miner, which proposes none of its routed deviations again.

LLM-as-judge practice shapes it:

- **Code for anything checkable, the judge only for what a parser can't answer** ([Arize, *How to build LLM-as-a-Judge evaluators that hold up in production*](https://arize.com/blog/how-to-build-llm-as-a-judge-evaluators-that-hold-up-in-production/)). Hence the script first, and an auditor that never re-litigates its rules.
- **Judge the trajectory, not only the outcome**, the tools chosen, their arguments and the steps skipped ([Arize, *Agent evaluation*](https://arize.com/blog/agent-evaluation-llm-judge/)). The transcript reports are the trajectory.
- **A narrow rubric grounded in observable evidence, with fixed labels.** Each finding quotes the step it broke and the transcript line that shows it, and carries one of two verdicts. A judge's known biases (position, verbosity, self-enhancement) are reasons to keep it from judging its own author's work and from scoring on a scale ([Zheng et al., *Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena*](https://arxiv.org/abs/2306.05685)): it runs fresh, never as a fork.
- **An unusual order the text allows is no deviation.** The near-miss eval holds it to that, as the script's tests hold the script.

### Routing

Each deviation, the script's and the auditor's, is tagged:

- **run-fault**, the run broke the rule: a lesson, with the project's home, as the retro routes a lesson;
- **rule-misfit**, the rule doesn't fit what the step had to do: an upstream workflow issue, filed as the retro files an upstream lesson ([ADR 0017](0017-problems-found-in-a-project-go-upstream-as-scrubbed-approved-issues.md)).

It runs every sign-off, after the push and before the retro, so the auditor's cost is in the instance summary the retro miner judges (#328), which holds it to the efficiency job. The sign-off report gets a conformance line. The retro keeps its two jobs, lessons and efficiency.

## Consequences

- An instance from before the brief event carried its hash matches only the briefs still saved under their names.
- Rule 4 trusts the event log: an instance whose hooks didn't log (a plugin version from before the log) reads as every write unjudged. The gate decisions are logged since [ADR 0043](0043-every-session-on-an-issue-is-recorded-in-a-ledger-and-the-workflow-logs-its-events-beside-it.md).
- A write by a Bash command the guard's detection doesn't recognise (`dd of=`, `git apply`) is the post-command check's to catch, as before; the script reads only what the guard reads.
- The verify results check reads the issue through `gh`, so a project on another tracker gets "not checked" with why.
