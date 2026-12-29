# A kotlin-spring root below the top gets a kotlin-lsp plugin of the project's own

kotlin-lsp imports a Gradle build by itself only from the folder the session starts in ([Kotlin/kotlin-lsp#95](https://github.com/Kotlin/kotlin-lsp/issues/95), open; [#172](https://github.com/Kotlin/kotlin-lsp/issues/172), closed as not planned). With a root in `api/` it finds no build, and find-references comes back empty with no error, which reads as "nothing uses this". The server's own way to name the builds is its [`projects` setting](https://www.jetbrains.com/help/intellij-vscode/Project-import.html#monorepos-and-multiple-projects), which Claude Code can pass only through a plugin's [`initializationOptions`](https://code.claude.com/docs/en/plugins/manifest-reference#lspservers). Anthropic's kotlin-lsp plugin passes none.

So setup writes a plugin into the project:

- **`.claude/skills/kotlin-lsp-roots/.claude-plugin/plugin.json`** starts kotlin-lsp with one Gradle entry per build: the nearest settings file at or above each kotlin-spring root in the config, else the root's own build file. When the only build is the one at the top, there is no such plugin.
- **Setup owns the file.** A changed root rewrites it, and it goes when no root needs it, so `--check` reports a missing or a stale one like any other drift. The project's own formatting isn't drift.
- **Anthropic's plugin is turned off in the project's settings** while this one is there, since the first server to claim `.kt` wins. The session-start check takes either.

Claude Code loads a plugin folder in `.claude/skills/` for everyone who works in the repo, with nothing to install ([docs](https://code.claude.com/docs/en/plugins/loading#plugins-shared-through-a-repository)). It does so only once the folder is trusted, and only in a session started at the project's top. A session started elsewhere has no Kotlin server.

Tried on kotlin-lsp 271.6135.0, over LSP, in a repo with a build in `api/` and one in `billing service/`: with the options setup writes, references resolved across files in both, and without them both came back empty. They also come back empty, with no error, until the first import is done, which took two minutes with an empty Gradle cache.

## Considered options

- **A directory marketplace in the repo.** It takes a marketplace file, a settings entry and an install on each machine, and a marketplace is registered once per machine by name, so two worktrees or two projects would share one.
- **`workspaceFolder` in a plugin's server.** It moves the server to one folder, so a second root is still not imported.
- **A Gradle build at the top that includes each root (`includeBuild`).** It changes the project's build for the editor's sake.
- **Only warn.** The agent would still get an empty answer it can mistake for a real one.
