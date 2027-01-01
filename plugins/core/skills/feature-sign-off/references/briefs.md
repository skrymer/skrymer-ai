# Briefs

Each judging agent's contract (its angles, rules of evidence and report shape) lives in its core
definition, so a brief carries only what changes per run. Its template, `briefs/<agent>.txt`
beside this skill, is only those slots. The renderer fills it, and the resolutions pass checks
each sent brief against the rendered one by exact diff, so a brief is sent as printed or not at
all. A pointer to the saved file is not the brief, since nothing shows the agent read it, and a hook refuses
a launch with anything but the rendered text:

```
node <scripts>/brief.mjs <agent> [--label <name>] [--commit <sha>] [--base <ref>] [--issue <file>] [--closing] --slot <name>=<value> … --slot-file <name>=<file> …
```

It prints the brief and saves it in the repo's git dir under `skrymer-ai/sign-off/briefs/`. A
re-run of an agent takes a `--label` (`--label 2`), and so does its transcript check. Each blind
arbiter takes one always, its pack row id, since each settles its own split, and so does each
mutant triager, its stack as the survivors file names it (`--label react-web`, `react-web-2` for a
re-sweep's). `--commit`
defaults to HEAD, which is the commit the judging message points at once you've committed.
The base is the merge base with origin's default branch; a repo with no origin names it with
`--base <ref>`. Give every judge `--issue <file>`, the saved text of the issue that the pack lint takes
too: the brief then lists what the user has ruled on (each `- **Ruling (<date>):** …` line), so no
judge raises it again. It also tells the ledger, the break-it tester and the resolutions pass which criteria the user marked
low, and the tester which are important, so never say that in a slot.

**A judge has two rounds, and the adversary one.** A round is a commit it is briefed on, and a brief
rendered again under the label it had is a relaunch: it keeps its commit and starts none. The renderer adds the commits since the first round to a
second round's brief, and refuses a third. `--closing` makes the code reviewer's second brief its closing review, when
every fix was to low criteria alone. The break-it tester has no such limit, but from a sign-off's third on its diff is
what changed since the tester before it, and it derives new charters from that alone.

The renderer fills from the branch: the repo, whether it is a worktree, the base, the commit, and
the gate's diff, saved without lockfiles. For the conformance auditor it fills core's scripts folder, whose `transcript.mjs session` reads a session's steps on the issue. For the design reviewer it also fills the principles
doc's path and the playbooks the commit's changed files follow, from the project's skill rules. For the acceptance ledger it fills how each stack root the change touches names a test, from its pack's `testName`, and each further runner of one it touches (`testRunners`), and leaves that line out when none names its form. For the break-it tester it makes an empty folder outside the repo, new for each label, for the files a charter feeds the app, and for the verdict auditor it names the decisions file. The verify walker walks the checkout, so its brief renders only for the commit that is checked out, and the renderer keeps the repo's state beside it: the walker's transcript check fails when anything in the repo changed since. Fill every other slot. A slot with nothing to say takes
"none", and one left out stops the render. `--slot` takes its value literally; `--slot-file`
reads one from a file, for output too long to quote, such as the scope script's. The retro miner's
`usage`, `instance`, `rework` and `audit` are too long to send, so its brief names each file and the
miner reads it: keep the files until it has handed back.

| Slot | What it holds |
| --- | --- |
| `what` | What the change does, in one or two sentences in the code's own terms: description, never assessment |
| `issue` | How to read the issue: `gh issue view <n>; gh issue view <n> --comments`, the local issue file, or none. Several issues take one line each |
| `parent` | The parent issue, read the same way, or none |
| `files` | The files that matter most, or that other agents already read, to start from |
| `scope` | `adr-scope.mjs`'s output, whole (check-adrs) |
| `pack` | The resolutions pack's path |
| `rows` | `all`, or, for a pass after the second, the ids of the rows the last one rejected, now fixed, and of each row added or changed since it, and no other. A Ledger row's id is its ledger and row, such as `acceptance-ledger-2 AC-1` (resolutions pass) |
| `transcripts` | One transcript report per agent the run spawned (`transcript.mjs <transcript>`, saved), each with its agent |
| `runs` | Each saved run the pack cites, with the HEAD and `git status` it was stamped with, or none |
| `scratch` | `you may copy the repo into <dir> and run tests there`, or `not allowed` |
| `tree` | The directory `arbiter-tree.mjs --commit <sha>` printed: a plain export of the commit the positions were judged on, the same `--commit` the brief is rendered with (blind arbiter) |
| `question`, `position1`, `position2` | The blind arbiter's one question, and each position with the evidence its agent cited, quoted from its transcript |
| `results`, `head` | The verify results file and the commit its head file names (verdict auditor) |
| `stacks` | Each stack the plan names for verify, `<root> by /<pack>:verify`, on one line (verify walker) |
| `walk` | `all`; `stale` after a fix, or the criteria by key in a small change; a carry the auditor refused by its key, `AC-12.3`; `values only` (verify walker) |
| `values` | Each value to drive with the criterion it belongs to: the ledger's `MET (probe: …)` rows, or the auditor's UNCOVERED and WEAK list, quoted, or none (verify walker) |
| `probes` | Each `MET (probe: …)` row the acceptance ledger returned, quoted, or none |
| `memory` | The memory index's path, or none (retro miner) |
| `usage` | `transcript.mjs run --pack <pack> <every transcript>`'s output, whole: rounds per gate, each agent's usage and timing, and the conductor's usage, or unavailable (retro miner) |
| `instance` | `transcript.mjs run --instance`'s output, whole: every session of the issue, its tokens and time, its phases, its biggest costs and its workflow events, or unavailable with why (retro miner) |
| `rework` | `rework.mjs`'s output, whole: each recorded issue's sign-off entries, rework time, idle time, waiting for the user, size, speed, decisions, escaped bugs and findings, each gate's runs, agent time, rounds, findings, fixes and fixes an hour, its cost at list price, by round where it had several, the findings by gate, class and step, and each class recurring across issues (retro miner) |
| `conformance` | `transcript.mjs conform --instance --pack <pack> --issue-file <file>`'s output, whole: what it checked and each deviation with its evidence (conformance auditor) |
| `sessions` | Each session id the conformance output lists under `sessions:`, or none (conformance auditor) |
| `audit` | The conformance auditor's report, as it returned it (retro miner) |
| `docs` | The docs the plan names for the diagram auditor, from `signOff.diagrams` |
| `language` | `language.mjs`'s output, whole (language judge) |
| `epic` | How to read the epic: its file, `gh issue view <n>`, or none |
| `survivors`, `report`, `log`, `notes`, `standing` | The sweep's survivors file, engine report and log, the engine notes, and the stack's known survivors file or none, as `known-survivors.mjs standing <survivors file>` prints it (mutant triager, which takes `issue` too: a styling survivor is judged by its criteria) |
| `stack`, `verify`, `app`, `targets` | The project config's stack entry, the verify entrypoint, the URL or drive command the verify `open` printed (or its STOP), and each target with its size (break-it tester) |
| `driving`, `heuristics`, `inputs`, `claims` | The pack's driving, heuristics and probing references by absolute path, and each CLAIM row as a claim to test, or none (break-it tester) |

The blind arbiter's brief has no diff, by design: the code's state is not evidence for either
position. Nor does it name the repo: it names the export as its tree, so nothing past the
positions' commit, a later commit, the sign-off folder or the pack, can tell it which position the
branch took (ADR 0052). A position carries what its agent cited, never your resolution row, and never a "for
example" that is one position's framing.
