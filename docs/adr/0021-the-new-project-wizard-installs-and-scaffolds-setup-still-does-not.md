# The new-project wizard installs and scaffolds; setup still does not

Setup wires up the tools a project already has, but installs none and never edits a build file, because it runs on projects that belong to someone. Starting a new project on the workflow therefore took a page of manual steps in a fixed order: scaffold with shadcn, add Vitest, Testing Library, MSW, Playwright and Stryker with the right config and tsconfig types, commit, then run setup (the README's *Starting a new project*). Each step skipped or misordered surfaced later, as a failing build, a missing skill or silent drift.

So a wizard, `skrymer-ai new`, builds the project, and it may do what setup may not: run the scaffolders, install pinned packages, and write and edit any file. The line holds because of where the wizard acts:

- **Only in an empty folder.** It refuses a folder holding anything but its own answers file, so it never touches a file someone else wrote. The project it edits is the one it is creating.
- **Only after the plan is shown.** It lists every step and asks once before it takes any; with `--yes` it prints each command instead. Backing out of a question or declining the plan leaves the folder empty. Only `--yes` with an answers file skips the questions, and a run with no terminal to ask in refuses without both.
- **Through setup for the workflow itself.** Once the app is scaffolded it runs setup's own planner, so the workflow files, gates and CI are setup's, with no second copy. It writes `.claude/settings.json` from setup's plan directly: ADR 0009 protects that file from Claude, and the wizard is a program the user runs outside Claude Code.

It runs in a real terminal rather than in Claude Code, because Claude Code gives the commands it runs no terminal input, and the wizard's questions use [gum](https://github.com/charmbracelet/gum). The packs declare what each stack needs (`create`: its title, why to pick it, the commands it needs on the machine, the questions it adds and its steps), so core knows no stack, as with setup. A frontend and the backend it calls are built together from the packs' compose services, one whose `upstream` another `provides`, each in a folder named for its service, and setup joins them as it would any two roots. Before asking anything the wizard names each command the machine lacks, with how to install it. It runs from the repo (`npx github:skrymer/skrymer-ai new`, with `#<tag>` to pin a release), with nothing published to npm. It installs the plugins setup's settings enable, and can create the project's GitHub repository with `gh`. Choosing the architecture stays with `/core:architecture`, which the wizard offers to open Claude Code on once it is done.

## Considered options

- **Setup installs too.** One command would do both, but setup runs on existing projects, where an install or a build edit changes someone's code without their review. Keeping setup install-free keeps it safe to run anywhere.
- **The wizard inside Claude Code.** Claude Code's question picker works there, and the answers reach Claude, but every install becomes a permission prompt and the wizard can't run before Claude Code and the plugins are installed.
- **Documented steps only.** The README's walk-through stays as the reference, but a page of steps is where the misordering came from.
