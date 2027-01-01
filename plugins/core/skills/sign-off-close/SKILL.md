---
name: sign-off-close
description: The closing phase of core:feature-sign-off, which invokes it once every gate has passed: the last check, the design findings log, the commit and push, the conformance check, and when they are due its auditor and the retro with its miner, routing each deviation and lesson (upstream ones through core:report on the user's yes). Use only inside a running sign-off, after its gates; never to commit, push or run a retro on its own.
user-invocable: false
---

# Sign-off close

The closing phase of [`/core:feature-sign-off`](../feature-sign-off/SKILL.md), which invokes this
skill once every gate has passed and keeps every rule it states, its run log included. Run the
scripts from the project root, where `<scripts>` is `<base>/../../scripts`, core's scripts
directory, and `<base>` is this skill's base directory. **Render every brief** with
`node <scripts>/brief.mjs` and send its output exactly as printed, never retyped or added to
([../feature-sign-off/references/briefs.md](../feature-sign-off/references/briefs.md)). When
these are done, the sign-off emits its report
([../feature-sign-off/references/report-template.md](../feature-sign-off/references/report-template.md))
and runs `node <scripts>/sign-off.mjs done`, its last command, on the branch it signed off.

## After the gates

1. If any gate changed code, run `node <scripts>/sign-off.mjs check` once more. It must pass before the commit.
   With verify in the plan, its `result check <issue> --explore` must pass too (with `--issue <file>` for a local issue, and without `--explore` for a small change): a verdict from before a
   code change is walked again, or carried and the carry judged by the verdict auditor, as the sign-off's
   gate 4 says, which the final pack lint also checks.
2. **Publish the decisions** the sign-off took, if any
   ([../feature-sign-off/references/decisions.md](../feature-sign-off/references/decisions.md)), then
   **lint the pack for the last time**, whether or not any gate changed code:
   `node <scripts>/pack-lint.mjs <pack> --issue <file> --final`, which also fails a claim still
   open, a row the last resolutions pass to judge it rejected, and a walk-through verdict the code has changed under. It prints each criterion
   a decision leaves unmet, each one marked low, and each source file changed since the last code review. A problem it names goes back to the gate that owns the row.
3. **Log the design findings**, whether or not any gate changed code:
   `node <scripts>/design-findings.mjs <pack>` adds the pack's design findings, fixed or
   justified, to the branch's log under `docs/design-findings/`. The log goes in the commit, so a
   later sign-off's retro can see a finding recur. When the mutation gate ran, also run
   `node <scripts>/known-survivors.mjs add <pack>`, which keeps the verdicts that stand for the next sweep, in the same commit.
4. **Commit and push** on the feature branch, grouped by concern, each logged decision still a commit
   of its own. Open the PR if the user wants one, noting the gates that ran, and linking the decisions
   issue with how many wait for review, and each criterion the lint printed as left unmet or marked low, by its id, and naming each source file it printed as changed since the last code review, by its path. When the issue is a bug, the fix now shows what let it through: read
   its newest `**Escaped from:**` comment, and where it has none, or names another feature or gate than the fix
   shows, run `node <scripts>/escaped-bugs.mjs mark <bug> --from <issue> --gate <gate>`, or with `--unknown`
   when the history doesn't show the feature.
5. **Conformance.** Check each step of the issue's workflow instance against its own skill or
   agent text (ADR 0046). Run `node <scripts>/transcript.mjs conform --instance --pack <pack> --issue-file <file>`,
   the issue's text the final pack lint took, and save its output: the sign-off's order and presence, every judge's brief and type, the required
   artifacts, and the gates on every write, each deviation with its evidence. It runs in every
   sign-off, and you route what it finds. **Its auditor and the retro run only when the plan says they are due**,
   or the user asks; otherwise report both as not due, never as passed, and skip to the report. When due, spawn the
   **conformance auditor** (`core:conformance-auditor`) with that output
   (`--slot-file conformance=…`), the session ids it lists under `sessions:`, every
   transcript report, the pack and the issue, which its brief names, and save its report. It judges what the script
   can't, whether each step did its own numbered steps, musts and outputs, and tags each
   deviation, the script's and its own, `run-fault` or `rule-misfit`, with its home. Route each
   as the retro's lessons are routed below: a run-fault is a local lesson in the project home it
   names; a rule-misfit whose text is in a skrymer-ai plugin is an upstream issue, filed by the
   same steps on the user's yes, one in the project's own skill or agent is a local edit of that
   file, and one in another plugin is a local workaround in the project file it names. A deviation never blocks or undoes the push. The auditor runs
   before the summaries, so its cost is in the instance summary the retro judges.
6. **Retro**, when it is due. Save two summaries and the rework report:
   - the run summary, `node <scripts>/transcript.mjs run --pack <pack> <every transcript>`: each gate's rounds,
     each agent's usage and timing, less any agent launched before this sign-off, and your own usage, read from the session transcript the
     subagents sit under, or "unavailable";
   - the instance summary, `node <scripts>/transcript.mjs run --instance`, for the issue the branch names, read
     from the branch by the script itself: every session that worked on the issue, as core's hooks
     recorded them in its session ledger, with the tokens, time, compactions, resumes and
     subagents across them, the split by phase, the biggest costs, and the workflow event log's
     summary. A missing ledger or transcript, or a branch naming no issue, reads "unavailable",
     with why;
   - the rework report, `node <scripts>/rework.mjs`: across every issue the repo's hooks recorded, the sign-off's
     entries and re-entries, the time in rework against the time before the first sign-off, each sign-off's idle time and
     waiting for the user, its size and changed lines, each issue's active time for the lines it changed, the
     decisions the user overturned and the bugs that escaped it, each gate's runs, agent time, rounds, findings, fixes, fixes an hour and cost, the
     findings the pack lint logged by gate, class and step, and each class recurring across issues.

   Spawn the **retro miner** (`core:retro-miner`) with every transcript report, the pack, the
   base, the design findings logs, both summaries (`--slot-file usage=…`,
   `--slot-file instance=…`), the rework report (`--slot-file rework=…`) and the conformance auditor's report (`--slot-file audit=…`), which
   its brief names for it to read, so it proposes none of the routed deviations again. It reports the instance's three biggest
   costs in tokens and time, each with a cut or why it bought quality, and proposes lessons, each
   with evidence and the one file it belongs in, a design finding that recurs as a lint or
   architecture-test rule, and cuts in tokens or time, each tagged `project` or `workflow`, with
   its expected saving. You apply the local ones: a skill, hook, lint or architecture-test
   edit goes on its own branch and PR, never onto the feature branch, and a memory entry is
   written directly. A cut that edits a skill, agent or brief lands only with that skill's
   behaviour evals passing at the same score before and after. "Nothing worth recording" is a
   result.
   An **upstream** lesson, whose home is a skrymer-ai plugin's cached copy, is never edited there.
   It goes to skrymer-ai as an issue, one at a time (skrymer-ai ADR 0017), the miner's draft
   filed by the steps in [/core:report's "File it"](../report/SKILL.md#file-it): scrubbed through
   `node <scripts>/report.mjs draft`, shown to the user exactly as printed, and filed with `node <scripts>/report.mjs file` only
   on their yes. A dropped draft is not filed.
