---
name: setup
description: Adopt the skrymer-ai workflow in this project, or report its drift with --check.
argument-hint: "[--check]"
disable-model-invocation: true
---

# Setup

The **planner** does the work: `node <base>/../../scripts/setup.mjs`, where `<base>` is this skill's base directory. Run it from the project root. It detects the stacks from each pack's marker files, computes every file change, and writes only on `apply`. Re-running it is how an existing project migrates, and a set-up project plans nothing.

Claude Code protects `.claude/settings.json`: no script may write it, and every write goes past the user (ADR 0009). So `apply` leaves that file, and the session writes it with the Write tool, which asks the user.

Arguments: $ARGUMENTS

## With `--check`

Run `node <planner> check` and show its output as printed. Stop there: `--check` writes nothing.

Done when: the report is in front of the user.

## Otherwise

1. **Plan.** Run `node <planner> plan` and show the whole output: the stacks found, what the machine lacks with its install (a language server, or mise), the architecture line, any stacks entry to add to an existing config by hand, any other step by hand, any suggestion, any file the planner cannot read, anything it skipped, the git config it sets, the skills it installs from upstream, the diff of each file, and the starter diffs. Then ask the user one question.
   - With no `Architecture:` line, the project's architecture is chosen: ask them to confirm the plan.
   - With an `Architecture:` line, the architecture isn't chosen yet: either the plan writes each pack's default variant marked not chosen, or the existing ADR doesn't record the app profile and quality attributes. Ask them to pick one: **choose the architecture now with `/core:architecture`, then apply the rest of the plan** (recommend it: the architecture is chosen from what the app does and the quality attributes it must meet, and the default is only what a skip leaves); **apply the plan as it stands**; or say what is wrong with the plan.
   Done when: the user has picked, or said what is wrong with the plan. A wrong or missing root is fixed in `.claude/skrymer-ai.config.mjs` after applying, because the planner proposes only what it detects. A file the planner cannot read stays unplanned until it can, and the user hears which.

2. **Choose the architecture**, when the user picked it. Invoke `core:architecture` with the Skill tool, tell it setup invoked it and applies next, and follow it until it has written or amended the architecture ADR and drawn the diagrams in `docs/architecture.md`. Leave out its hand-back line telling the user to run `/core:setup`: setup is already running. Then run `node <planner> plan` again and show it: setup writes no default ADR over the grill's, and plans the chosen variant's architecture test. The user approved the rest already, so ask again only if more than the architecture changed. When the user applied as it stands, tell them the ADR's architecture is not chosen and the diagrams are placeholders, that `check` reports both until `/core:architecture` chooses it and draws them, and that it can run at any time.
   Done when: the grill has written the ADR and drawn the diagrams, or the user has heard how to do both later.

3. **Take the starter changes**, when the plan shows `Starter changes since <release>`. The wizard wrote these files once and setup never writes them (ADR 0047). `apply` moves the answers to this release, after which the plan no longer names the changes, so take them first. Read each one's entry in `node <planner> plan --json` under `starters.files`: `before` holds the older release's content and `after` holds this release's, null where it has none. Then act on the step the plan names by hand at that path:
   - The project hasn't changed it: write `after` over it.
   - The project has changed it since: apply the starter diff to it by hand, keeping the project's own changes.
   - The wizard now writes it, or no longer writes it: add it, or delete it, when the step's condition holds. Ask the user when the project's own code has taken the starter's place, for example a template screen the app replaced.
   Done when: each named starter file is taken, or the user has said to leave it.

4. **Apply.** Run `node <planner> apply`. It names the files it wrote, the protected files it left, the git config it set and the skills it installed. Setting `core.hooksPath` is part of the plan the user approved, so if `apply` could not set it, run the `git config` line it prints. A skill install it could not make (the sandbox may block its network or its write) goes to the user as the `!` line it prints, since a retry from the session's Bash fails the same way.
   Done when: it exits 0, `core.hooksPath` is set if the plan set it, and each planned skill is installed or its `!` line is with the user.

5. **Write the settings.** If `apply` left `.claude/settings.json`, run `node <planner> plan --json` and write that file with the Write tool, using the `after` of its entry in `changes`, exactly as given.
   Done when: the write is made, or the user has declined it.

6. **Hand over the install.** Installing plugins writes Claude Code's own config, so the user runs it. Give them the lines to run with the `!` prefix, every marketplace before any plugin:
   - First `! claude plugin marketplace add skrymer/skrymer-ai#<ref> --scope project`, for a machine that lacks the marketplace, with `<ref>` the `ref` of the `skrymer-ai` source in the settings, so the plugins install from the release the project is pinned to.
   - Then `! claude plugin marketplace add <source> --scope project` for each other marketplace the settings declare, such as Spring's for Spring Tools, with `<source>` its `url`, or its `repo` with `#<ref>` when it has one.
   - Last, one `! claude plugin install <plugin> --scope project` per plugin the settings enable.
   Done when: the user has every command.

7. **Finish by hand.** Tell the user, for each that applies:
   - An edited `package.json` (Probity removed) needs the package manager's install, so the lockfile drops it too.
   - Each line under the plan's `This machine lacks what the project runs:` heading, with the install it names. Until a language server is on the `PATH`, its code-intelligence plugin does nothing. Until mise is, the tools `mise.toml` pins aren't installed. `check` names these too, without counting them as drift, since they are the machine's, not the project's.
   - A new `mise.toml` and `justfile`: `mise install` installs the tools `mise.toml` pins (a new mise config also needs `mise trust` once), and `just` lists the dev commands.
   - Spring Tools, enabled for a `kotlin-spring` root, needs Java 21 or newer and Node 22 or newer, and downloads its language server (about 100 MB) on the first session. A project that doesn't want it sets it to `false` in `enabledPlugins`, and setup leaves it off.
   - The packs' hooks and skills load in a new session.
   - An entry the plan said to add by hand goes in the project config, and a line under "By hand" goes where it names, such as the line that runs the skrymer-ai hook from a husky pre-commit hook.
   - A line under "Suggested" is a convenience the project may skip, such as DevTools; `check` never reports it.
   - The pre-commit hook, the CI workflow, `mise.toml` and the `justfile` are new files to commit, and so are the files a skill install adds, `skills-lock.json` among them.

8. **Validate.** Run `node <planner> check`.
   Done when: it reports no drift, or the user has heard what each remaining line needs. After a
   skipped grill, the architecture ADR's line and the placeholder diagrams' line are expected:
   they stay until `/core:architecture` chooses the architecture and draws the diagrams.
