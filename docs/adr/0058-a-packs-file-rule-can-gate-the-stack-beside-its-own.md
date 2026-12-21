# A pack's file rule can gate the stack beside its own

A pack's file rules are anchored to its own stack's roots, so a rule can gate only that pack's files. The desktop pack's local API and data rules (ADR 0034, ADR 0035, ADR 0037) govern code in two roots, though: the shell's side in `desktop/`, and the backend's guards, MCP tools, database and backup in `backend/`, which belongs to the kotlin-spring stack. When `desktop:desktop-dev` split into gated skills (ADR 0057, #441), the backend half of those rules had no gate: a session could rewrite `LocalApiSecurity` or `Backups` with only `kotlin-spring:backend-dev` loaded, which states none of them.

## Decision

- **A pack's file rule may name a stack beside its own:** `beside: { pack, root }`, the root relative to the rule's own stack's root, as a verify block's `supersedes` names the SPA it walks (ADR 0041). The config anchors that rule to the named stack's root, `desktop/../backend` being `backend/`, and to nothing else.
- **Only where that stack is.** The rule applies when the project has a stack of that pack at that root, both sides normalised, so `backend/.` is `backend`. A second backend elsewhere in the project, or a backend at another path, is not gated by it.
- **The rule still names its own pack's skills.** The desktop pack's rules beside the backend gate `desktop:desktop-local-api` on its `localapi/` package and the MCP tools in a feature's `api/` package (`*Tools.kt`), and `desktop:desktop-data` on its `database/` and `backup/` packages and its `build.gradle.kts`, which downloads PostgreSQL and gives the tests no container, as the kotlin-spring pack scaffolds them for a desktop app. The kotlin-spring pack knows nothing of the desktop.
- **A bad `beside` is the pack's error.** One that is no `{ pack, root }`, or names a pack that isn't installed, is a config error naming the pack and the rule, never a throw blamed on the project's config.

## Options weighed

- **The desktop wizard writes project rules into `.claude/skrymer-ai.config.mjs`.** Setup writes that file from the stacks it detects, and a project's rules are its own: they would not follow a release that renames a skill or a package, and projects set up before the release would never get them.
- **The kotlin-spring pack gates its desktop-only packages on the desktop skills.** The packages exist only in a desktop app, but the backend pack would then name another pack's skills, and fire them in a project where that pack may not be installed.
- **Gate the whole backend on the desktop skills.** Every controller and migration would need the local API's and the data's rules loaded, most of them for nothing.

## Consequences

- A write to the backend's guards, MCP tools, database or backup code is refused until the desktop skill whose rules govern it is loaded, and `desktop:desktop-dev`'s pointer to its siblings is true for both roots.
- A backend file of these rules outside those packages, such as a cache listening for `DataRestored`, is reached only by the prompt rules and the skill's description.
- A project whose backend is not at `../backend` from the shell keeps the shell's gates and loses the backend's; it can add its own `skills.files` rules.
