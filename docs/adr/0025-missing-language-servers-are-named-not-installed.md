# Missing language servers are named, not installed

The packs enable Anthropic's code-intelligence plugins, `kotlin-lsp` and `typescript-lsp`. Each only names its language server's command (`kotlin-lsp --stdio`, `typescript-language-server --stdio`), so on a machine without it the plugin is enabled and does nothing, silently ([kotlin-lsp](https://claude.com/marketplace/plugins/kotlin-lsp), [typescript-lsp](https://claude.com/marketplace/plugins/typescript-lsp)).

So each pack's `lsp` entry names its plugin, its server's command and how to install it, and:

- **Setup's plan and check name each missing server** with its install. `check` doesn't count it as drift: the PATH is the machine's, not the project's, and a CI runner has no use for a language server.
- **The wizard names them when it finishes,** before it offers to open Claude Code, and doesn't refuse to start without them: a missing server leaves a plugin idle, not the project broken.
- **Neither installs one.** kotlin-lsp comes from a Homebrew tap or a release zip ([Kotlin docs](https://kotlinlang.org/docs/kotlin-lsp.html)), and Homebrew is one choice among several on Linux, not its default ([Homebrew on Linux](https://docs.brew.sh/Homebrew-on-Linux)), so the install names both routes. typescript-language-server installs globally with npm, which ships with Node.

## Considered options

- **Install them as wizard steps.** A global install writes outside the project, and kotlin-lsp has no installer every Linux machine has.
- **Make a missing server a wizard prerequisite**, like Java or Docker. It would block a scaffold that builds and tests fine without one.
