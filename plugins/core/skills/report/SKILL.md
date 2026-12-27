---
name: report
description: File a problem with skrymer-ai itself, such as a gate that refused a harmless change or a skill whose advice is wrong, as an issue on skrymer-ai, drafted from this session, scrubbed of the project and filed only on the user's yes.
argument-hint: "[what went wrong, in a sentence]"
disable-model-invocation: true
---

# Report

Sends a misfire of skrymer-ai's own hooks, skills or agents upstream, as an issue on
`skrymer/skrymer-ai` labelled `needs-triage`. It is for problems with the workflow, not with the
project: a lesson about the project's own code, config or memory stays here.

The **report script** does the scrubbing and the filing: `node <base>/../../scripts/report.mjs`,
where `<base>` is this skill's base directory. Run it from the project root. It takes the
project's directory, remote, package and Gradle names, stack roots, paths and the config's
`report.redact` terms out of the draft, and checks the approved text again before filing.

## Draft from the session

The user may give only a sentence. Find the rest in this session, and ask only for what isn't
there:

- **What misfired**, by its plugin name: a gate (`core`'s `tdd-gate`, `skill-gate`, `settled-gate`,
  `duplication-gate`, `migration-gate`, `gated-write-guard`, `test-output-guard`, `push-guard`, `plan-mode-guard`,
  `bash-write-check`), another hook
  (`format`), a skill (`core:tdd`, `react:frontend-dev`) or an agent (`core:adversary`). A gate's
  refusal ends "If this refusal from core's <gate> is wrong, the user can run /core:report …",
  which names the gate.
- **The refusal or output**, quoted exactly as the session shows it.
- **A minimal repro**: for a hook, the tool call that was refused (the command, or the file path
  and what was written) and the config lines that matter, quoted from `.claude/skrymer-ai.config.mjs`
  (read it: the `tdd.files` or `stacks` entry that gates the path, say); for a skill, the prompt and
  the files it acted on. The maintainer reproduces it from the repro alone, without the project.
- **The workaround** used locally, such as a `tdd.ignore` entry, or "None".

## File it

1. Write the draft as JSON (`title`, `body`, `kind`: `hook`, `skill` or `agent`, `plugin`,
   `repro`, `workaround`) to a file in the session's scratch space. The body says what happened
   and what should have happened, in plain words.
2. Run `report.mjs draft <file>`, and show the user the scrubbed `{ title, body }` exactly as it
   printed it. Ask whether to file it, edit it, or drop it. While a
   sign-off runs, the question holds `Only you can answer this: it acts outside the repo or destroys data`. Nothing is filed without their yes.
3. On a yes, write the approved `{ title, body }`, with the user's edits, to a file and run
   `report.mjs file <file>`. Relay its output: the issue's link, a term the check found left in
   an edited text (take it out and ask again), or the text to file by hand when `gh` failed.
