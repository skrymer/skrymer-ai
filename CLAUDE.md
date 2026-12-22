# skrymer-ai

The workflow's plugins. Decisions are in `docs/adr/`, terms in `CONTEXT.md`, and how to develop and test in the README's *Developing* section. Run `npm run check` before a PR.

## A rule a machine can hold is a check, not prose

When you add or change a rule in a skill, first ask whether a machine could tell that it was broken. If so, build the check, in this order of preference:

1. a lint rule or an architecture test, when the finished code shows it;
2. a script (`setup --check`, the generated pre-commit hook or CI, a sign-off check), when it takes several files, the config or the commit;
3. a hook, only when it is about what the agent does and the code can't show it.

- Add the check in the same change as the rule, or link the issue that will.
- Its message says what is wrong, why, and what to do instead. Test code that must fail and code that must pass.
- Once the check ships, cut the skill's text or shorten it to what the agent needs before it writes the code.
- Leave a rule as prose when it needs judgement, or when a check would often be wrong.

Why: [ADR 0059](docs/adr/0059-a-rule-a-machine-can-hold-is-a-check-not-prose-in-a-skill.md).
