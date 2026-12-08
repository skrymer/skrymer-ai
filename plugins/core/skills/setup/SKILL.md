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

1. **Plan.** Run `node <planner> plan` and show the whole output: the stacks found, the architecture line, any stacks entry to add to an existing config by hand, any other step by hand, any file the planner cannot read, anything it skipped, the git config it sets, the skills it installs from upstream, and the diff of each file. Ask the user to confirm it.
   Done when: the user has approved the plan, or said what is wrong with it. A wrong or missing root is fixed in `.claude/skrymer-ai.config.mjs` after applying, because the planner proposes only what it detects. A file the planner cannot read stays unplanned until it can, and the user hears which.

2. **Offer the architecture grill.** When the plan prints an `Architecture:` line, the project has
   no architecture ADR, and the plan would write each pack's default variant, marked not chosen.
   Ask the user, beside the plan's confirmation, whether to choose the architecture now with
   `/core:architecture`, and recommend it: the architecture is chosen from what the app does and
   the quality attributes it must meet, and the default is only what a skip leaves. With no
   `Architecture:` line, the project has its architecture ADR, so offer nothing.
   - **Yes:** invoke `core:architecture` with the Skill tool, and follow it until it has written
     the architecture ADR. Then run `node <planner> plan` again and show it: setup writes no
     default ADR over the grill's, and plans the chosen variant's architecture test. The user
     approved everything else already, so ask again only if more than the architecture changed.
   - **Skip:** go on to apply. Tell the user the ADR records the packs' defaults as not chosen,
     that `check` reports it until the architecture is chosen, and that `/core:architecture`
     chooses it at any time.
   Done when: the user has chosen, and on a yes the grill has written the ADR.

3. **Apply.** Run `node <planner> apply`. It names the files it wrote, the protected files it left, the git config it set and the skills it installed. Setting `core.hooksPath` is part of the plan the user approved, so if `apply` could not set it, run the `git config` line it prints. A skill install it could not make (the sandbox may block its network or its write) goes to the user as the `!` line it prints, since a retry from the session's Bash fails the same way.
   Done when: it exits 0, `core.hooksPath` is set if the plan set it, and each planned skill is installed or its `!` line is with the user.

4. **Write the settings.** If `apply` left `.claude/settings.json`, run `node <planner> plan --json` and write that file with the Write tool, using the `after` of its entry in `changes`, exactly as given.
   Done when: the write is made, or the user has declined it.

5. **Hand over the install.** Installing plugins writes Claude Code's own config, so the user runs it. Give them one line per plugin the settings enable, to run with the `!` prefix: `! claude plugin install <plugin> --scope project`. Put `! claude plugin marketplace add skrymer/skrymer-ai` first, for a machine that lacks the marketplace.
   Done when: the user has every command.

6. **Finish by hand.** Tell the user, for each that applies:
   - An edited `package.json` (Probity removed) needs the package manager's install, so the lockfile drops it too.
   - A code-intelligence plugin (`kotlin-lsp`, `typescript-lsp`) needs its language server on the `PATH`; its plugin page names the binary.
   - The packs' hooks and skills load in a new session.
   - An entry the plan said to add by hand goes in the project config, and a line under "By hand" goes where it names, such as the line that runs the skrymer-ai hook from a husky pre-commit hook.
   - The pre-commit hook and the CI workflow are new files to commit, and so are the files a skill install adds, `skills-lock.json` among them.

7. **Validate.** Run `node <planner> check`.
   Done when: it reports no drift, or the user has heard what each remaining line needs. After a
   skipped grill, the architecture ADR's line is expected: it stays until the architecture is
   chosen.
