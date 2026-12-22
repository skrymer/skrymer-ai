# Each skill has a single responsibility, and fits what a compaction re-attaches whole

The largest playbooks grew one rule at a time until each covered several jobs: `kotlin-spring:backend-dev` held the architecture, migrations and test data; `desktop:desktop-dev` held the shell, embedded PostgreSQL and backup; `core:feature-sign-off` held every gate of the sign-off. After a compaction Claude Code re-attaches only the start of each invoked skill, so these came back cut short, and the skill gate made the session reload them every time (#439, #441). Moving their rules into reference files to shorten them failed review three times over: a reference read before a compaction is gone after it, a rule reached only by a "read X when Y" pointer is missed whenever the trigger doesn't fire, and one-line heads squeezed into the budget dropped the part of a rule that made it work, or contradicted it.

## What the practice says

- **A skill is one capability.** Anthropic's authoring guide names a skill for "the activity or capability the Skill provides" and has its description say "what the Skill does and when to use it"; Claude picks the right one "from potentially 100+ available Skills" by that description, and vague or overly generic names are to be avoided ([Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices), *Naming conventions*, *Writing effective descriptions*). Content spanning several domains is organised "by domain to avoid loading irrelevant context" (*Pattern 2: Domain-specific organization*).
- **The body stays short.** "Keep the `SKILL.md` body under 500 lines", and "once a skill loads, its content stays in context across turns, so every line is a recurring token cost" (*Token budgets*; [Claude Code skills](https://code.claude.com/docs/en/skills), *Types of skill content*).
- **Compaction keeps the start of each skill.** "Claude Code re-attaches the most recent invocation of each skill after the summary, keeping the first 5,000 tokens of each", within "a combined budget of 25,000 tokens", filled from the most recently invoked skill ([Claude Code skills](https://code.claude.com/docs/en/skills), *Skill content lifecycle*).
- **One reason to change.** A module should have one reason to change, so that a change to one concern does not disturb another (Robert C. Martin, the Single Responsibility Principle).

## Decision

- **A skill has a single responsibility:** one activity, which its name and description state, and one set of rules that change together. A skill whose rules govern different files, or different phases of a workflow, is two skills.
- **A skill holds its rules whole.** Every standing rule and step is in its `SKILL.md`. Reference files hold examples, catalogues and long procedures a rule points to, never a rule found nowhere else.
- **A skill fits what a compaction re-attaches whole.** Claude Code documents the cut as 5,000 tokens; in real transcripts the re-attached text is cut at 20,000 characters, base-directory line included. The skill check fails a body over 18,000 characters, counted as Claude Code cuts, in UTF-16 code units, leaving room for that line and short invocation arguments, which the re-attached text also carries. A skill invoked with long arguments can still come back cut, and the gate then reloads it. A code-heavy body can reach 5,000 tokens first, and the skill gate stays safe then: it counts a re-attached skill only when its text equals the one its invocation loaded, so a cut one is reloaded. A skill that can't keep its rules whole within the limit is split, not shortened.
- **A split skill is reached where its rules apply.** A file-gated skill is gated on the files its rules govern. The skill check fails a gated skill no prompt rule names, and the rule's pattern matches the prompts that lead to those files, shown by the skill injector's tests, so the session is reminded of it before the gate refuses a write. A playbook's rule that matches most prompts of its stack is marked `broad` and fills the injector's three reminders last, so a narrower skill keeps its place. A workflow split into phases invokes each phase's skill at that phase.

## Options weighed

- **Shorten the playbooks behind pointers.** It keeps one skill per stack, but each moved rule becomes as reliable as its trigger sentence, and is lost after a compaction; reviews of #443, #444 and #445 found rules dropped or contradicted at every round.
- **Exempt the large playbooks from the size limit.** Nothing is lost, but each is reloaded after every compaction, which is what #441 set out to end, and the playbooks keep growing.
- **Raise the limit.** Claude Code's cut is not ours to move.

## Consequences

- A session loads more, smaller skills, each only where its rules apply, and each comes back whole after a compaction.
- The 25,000-token budget is shared newest first, so a session that invoked many skills can still lose its oldest after a compaction; the skill gate then asks for it again before its next gated edit.
- Each new skill needs a behaviour eval, plus trigger and near-miss evals if the model can invoke it, and a prompt rule if a file rule gates it.
