# A rule a machine can hold is a check, not prose in a skill

A skill's rule holds only while the model has the skill loaded and follows it. Going over the skills against a baseline without the plugin (#453) found many rules that a lint rule, an architecture test or a hook could hold instead: a table cell read by its position, fake timers advanced outside `act`, a spec that seeds through a database client. As prose they cost context on every load, a person or a session without the skill can break them unseen, and each review has to look for them again. [ADR 0018](0018-design-is-judged-by-a-default-gate-and-architecture-is-enforced-by-tests-first.md) settled this for architecture: a rule a test can express is enforced deterministically, before any agent runs. This extends it to every rule in every skill.

## What the practice says

- **An instruction is a request.** Claude Code's docs call a prompt, `CLAUDE.md` or a skill non-deterministic: "there's no *guarantee* that it'll follow your instructions". A hook, a deny rule or a managed setting applies "every time, no matter what the model decided to do" ([Claude Code best practices](https://code.claude.com/docs/en/best-practices)).
- **The line between them.** "For a rule you don't want left to Claude's judgment, use a hook, a deny rule, or a managed setting." The same page warns about the reverse: "if you have hooks for things that are only preferences, delete them and let Claude decide."

## Decision

**When a machine can tell whether a rule was followed, a check holds it.** The first of these that can see the breach is used:

1. **A lint rule or an architecture test**, when the finished code shows it. It also holds for people, in the editor, the pre-commit hook and CI.
2. **A script**, when it takes more than one file, the config or the commit to see it: `setup --check`, the generated pre-commit hook and CI workflow, or one of the sign-off's own checks.
3. **A hook**, when the rule is about what the agent does, such as a command it runs or the order of its steps, and the finished code can't show it.
4. **Prose in a skill**, for what is left: judgement, and what the agent has to know before it starts.

**It applies as follows:**

- **A new rule names its check.** The change that adds a mechanical rule to a skill adds the check with it, or links the issue that will.
- **The failure message carries the rule**: what is wrong, why, and what to do instead, since it is what the agent reads at the moment it matters.
- **The skill's text shrinks once the check ships**, in the same change: cut, or shortened to what the agent needs before writing the code. Until then the rule stays whole in the skill. The skill's evals still pass afterwards.
- **A check has a test for each side**: code that must fail and code that must pass.
- **A check that would often be wrong isn't built.** A rule whose breach can't be told from sound code stays prose, and the design reviewer judges it. False alarms teach people and agents to work around a gate.

## Options weighed

- **Keep the rule in both places in full.** The agent reads it early and the check catches the rest, but the two drift apart, and the skill keeps its cost on every load. A short pointer in the skill does the first job.
- **Prefer hooks, since the workflow already runs them.** A hook sees only what Claude Code does. The same breach from a person, another tool or a merge passes, and each hook adds time to every matching tool call.
- **Leave it to the reviewers.** They judge probabilistically and cost tokens on every sign-off, and their attention is better spent on what no check can see.

## Consequences

- Most of a pack's new enforcement ships as lint presets, copied into the project and kept at the release's as [ADR 0044](0044-setup-copies-the-msw-lint-preset-into-a-frontend-and-keeps-it-at-the-release.md) does for MSW.
- A new check can fail code that passed before the upgrade, so the release's upgrade notes name it.
- The design reviewer can't cite a rule cut from a skill, and doesn't need to: the check ran first.
