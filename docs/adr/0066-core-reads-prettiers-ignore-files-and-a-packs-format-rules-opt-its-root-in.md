# Core reads Prettier's ignore files, and a pack's format rules opt its root in

A root at the project's top on Prettier formats what setup keeps there: the block in `CLAUDE.md`, the CI workflows and `.claude/`. Setup then reports its own files as drift, so it names the lines to add to `.prettierignore` (ADR 0047, #375). The react pack named them. The desktop pack formats the same files and named nothing (#384). Both packs carried a reader of `.prettierignore`, for the lint presets setup copies in, and the two read `.gitignore`'s syntax slightly differently.

## Decision

- **Core owns the reader and the step** (`plugins/core/scripts/prettier-ignore.mjs`). The step's text and rules are as they were.
- **A pack opts in through its format rules.** Setup names the step for a root at the project's top whose format rules run Prettier on Markdown or YAML. Those are the pack's, or the project's own where its config sets a `format`. Nothing new to declare, and a project that formats those files with something else, or not at all, isn't asked.
- **A pack asks core about its own copies.** `hand` gets `reformats(path, dir)`: whether Prettier would rewrite a file of the root, or of a root in `dir` beside it. The react and desktop packs use it for the lint presets (ADR 0044), as a pack can't import core (ADR 0004). An older core hands none, and the packs then name no ignore for a copy.
- **The wizard's own lines stay in the react pack**, which writes them into a new project. A test holds them equal to core's.

## Options weighed

- **A flag on the pack**, such as `formatsWorkflowFiles: true`. It would say again what the format rules say, and a pack that forgot it would repeat this bug.
- **The step in the desktop pack too.** That is a third copy of the list and a second of the step.
