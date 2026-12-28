# What the workflow needs is checked at session start and before the sign-off spends anything

A gate fails late when the machine lacks what it runs. Here are some examples. The desktop walk-through needs `xvfb-run` on a headless Linux box. The web walk-through needs Playwright's Chromium and a free dev port. A Testcontainers build needs a running Docker daemon. The React mutation sweep needs Stryker. The duplication gate needs jscpd. In each case, the sign-off found the gap only after it had built the branch and spawned agents. A project that pins a release (ADR 0022) can also load another one without anyone seeing it. That happens when a `skrymer-ai` marketplace was added from a local checkout, which shadows the pin, or when the plugin cache was never updated to the pinned tag.

Two checks now find these gaps early. Both live in `plugins/core/scripts/preflight.mjs`, and neither installs anything (ADR 0021, ADR 0025).

## Each pack declares its readiness checks

A pack fragment lists `ready: [{ gate, command, args?, why, install, when?, timeout? }]`. The config validates each field and names the field that is wrong:

- **`gate`** is one of the sign-off's gates, or `check` for the build step every sign-off runs.
- **`when(ctx)`** and a function `args(ctx)` receive the root's `read`, the `platform`, the `env`, and the root's resolved `verify` and `mutation` blocks.
- **A pnpm command** runs through the root's own package manager, as `check` and `format` commands do.

The checks the packs declare:

| Pack | Gate | Check |
| --- | --- | --- |
| desktop | verify | `xvfb-run` on Linux with no `DISPLAY` or `WAYLAND_DISPLAY`, the same condition `verify-app.mjs` uses to decide it needs one. Also `node scripts/launch.ts`, the launch contract (ADR 0041). |
| web-e2e | verify | The Chromium build Playwright bundles, at the revision the pinned `@playwright/cli` installs, fully installed. The cli's `install-browser --dry-run chromium` gives its folder. Verify pins every session to that build (`browserName: chromium`, channel `chromium`): without a `browserName` the cli takes channel `chrome`, the machine's Google Chrome, so a machine with Chrome alone would pass a probe the walk-through then fails, and one with only Playwright's Chromium would fail it ([Playwright browsers](https://playwright.dev/docs/browsers#chromium-new-headless-mode)). |
| kotlin-spring | check | `node scripts/docker-ready.mjs`, when the root's build or version catalog names Testcontainers. It finds the Docker host as Testcontainers does, in this order: Testcontainers Cloud's `tc.host`, `DOCKER_HOST` (a Podman socket included), `docker.host` in `~/.testcontainers.properties`, then the default, Docker Desktop and rootless sockets ([supported environments](https://java.testcontainers.org/supported_docker_environment/), [configuration](https://java.testcontainers.org/features/configuration/)). It then pings that host's Engine API, so it needs no docker CLI, as Testcontainers needs none. A host it can't reach by its scheme, such as ssh, is left to the build. |
| react | mutation | `pnpm exec stryker --version`. |

Every check is a single probe with a timeout: 5 s by default and at most 60 s. The probes run side by side, so the wait is the slowest one's. Each runs in a process group of its own, and one that runs past its timeout is killed with everything it started and reported as not ready. While any probe runs, the preflight holds exit, SIGINT, SIGTERM and SIGHUP handlers that kill the live groups, so a preflight that is itself killed leaves no probe behind. The wizard's `ready` checks, such as `docker info`, run through the same runner with a 20 s timeout, so a daemon that never answers can't hang it. A pack's `when` or `args` that throws, or args that aren't words, is named as the pack's fault, and the other checks still run.

## The sign-off's preflight

`preflight.mjs --sign-off [--issue <n>] [--base <ref>]` is the sign-off's step 0. It runs before the plan, the build and any agent. It runs these checks:

- **Every pack check for a gate the plan selects, at a root that gate runs at.** For an engine gate (`mutation`, `verify`), that means only at a root whose pack still provides the engine there after `supersedes`. A `check`-gate probe runs only at a root the branch touched, by `sign-off.mjs`'s own measure. A mutation probe runs only where `mutation.mjs`'s own scope finds something to mutate: a changed file the pack's `source` matches, not a test and not one the TDD gate ignores. A branch changing only tests, styles, `package.json` or CI asks for no engine. Both measures read the refs the clone has and never fetch, so an unreachable origin costs the preflight nothing.
- **A base for the briefs.** That is origin's default branch, or the commit `--base` names.
- **A tree git can commit on.** That means no merge, rebase, cherry-pick or revert left half done, no unmerged file, and no detached HEAD. Uncommitted work is fine, because the sign-off commits it. In CI (`--ci`, or the `CI` variable set, as CI services set it) a detached HEAD is no reason to stop, since a CI checkout is detached. A half-done merge or an unmerged file still stops it there, as it does anywhere.
- **`gh auth status --hostname <host>`,** when the tracker is GitHub and the change has an issue. The host is `GH_HOST`, else origin's host, else github.com, since without `--hostname` gh passes when any host is signed in ([gh environment](https://cli.github.com/manual/gh_help_environment)).
- **jscpd, when duplication is configured.** It must be in npx's cache, or resolvable on the registry through `npm view`. Neither downloads it. `SKRYMER_AI_JSCPD` is checked in its place when set. The sign-off runs no scan itself, but each fix it pins writes a test, and the duplication gate scans that test or, without jscpd, fails open and lets it through unscanned.
- **Each verify stack's `dev.port` free**, which #302 asked for. Nothing may listen on it, by verify-stack.mjs's own listener lookup, which would otherwise refuse to start late in the walk-through. The check is core's, for every pack whose verify names a port.

Each run is logged to the issue's event log (ADR 0043) as a `preflight` event: the outcome and the label of each check that wasn't ready, never the line. When any check fails, the preflight prints one line per failure, naming the check's pack and root, what fails without it, and its fix. It then prints a STOP and exits 1. The skill relays those lines and ends the run, so no build has run and no agent has been spawned. Because the script is a plain CLI, CI can also run it, with `--ci`.

## The session-start check

A SessionStart hook, `session-preflight.mjs`, runs the same check without `--sign-off`. Its scope differs from the sign-off's:

- **What it checks:** the enabled packs' language servers, and whether their plugins are enabled across the user, project and local settings. A language server's plugin is named unless it is on. A pack's own optional plugin, such as Spring Tools (ADR 0024), is named only when no settings name it, so one turned off on purpose stays off and unwarned. The language servers and mise come from `machine.mjs`'s `machineNeeds`, the list setup names too. It also checks mise where the project has a mise config, and that each command the packs' readiness checks name is on the PATH.
- **Pin mismatches:** when the project pins `skrymer-ai`, a loaded core outside Claude Code's plugin cache (`${CLAUDE_CONFIG_DIR:-~/.claude}/plugins/cache`, both paths with their symlinks resolved) is named. So is each enabled plugin of the marketplace whose version differs from the pinned tag. Both warnings name the pin and the commands that load it. This closes #320.
  - *Amended for #567.* The warning first gave `claude plugin marketplace update`, which leaves the marketplace on the ref it was added with, and it looked at core alone, so a pack stayed behind unseen. The commands are now `claude plugin marketplace add skrymer/skrymer-ai#<ref>`, then `claude plugin update` for each plugin behind the pin, at the scope it is installed at. Run on Claude Code 2.1.355, they load the pin at project scope, at user scope and from a local marketplace. At user scope the user's own marketplace entry is changed first, since the add refuses a source that differs from it.
  - What is installed where comes from `claude plugin list --json`, which takes about a second, runs only in a project with a pin, and is given 3 of the hook's 5 seconds. Claude Code's own record of installed plugins would be faster to read, but its format isn't documented. The list holds every project's installs and marks one enabled by its id alone, so only those of this project, or of the main checkout in a git worktree, count. Where the list or the user's settings can't be read, the warning gives both ways. A pin on a branch or a commit isn't compared.
  - For a shadowed pin it no longer advises `claude plugin marketplace remove`, which uninstalls the plugins and, run in the project, takes the pin out of its settings.
- **What it skips:** it doesn't run the probes, since they are the sign-off's to run.

The hook's behaviour follows the hooks docs ([hooks](https://code.claude.com/docs/en/hooks)):

- **It warns only.** It prints one compact warning as `systemMessage`, the "warning message shown to the user". It prints the same text as `additionalContext`, which reaches Claude before the first prompt, so Claude knows why a plugin or gate fails.
- **It fails open.** Any error exits 0 having printed nothing. A config that doesn't load is `session-context.mjs`'s to name.
- **Claude Code waits for it.** It waits for synchronous SessionStart hooks before sending the prompt, so the hook must be fast. Its own group in `hooks.json` gives it a 5 s timeout, beside the context hook rather than inside it. Matching hooks run in parallel.
- **Found commands are cached.** Each command found is cached for 24 h, keyed by a hash of the hostname and the PATH, so another machine or another PATH looks again. A command not found is never cached, so installing it clears the warning at the next session.
- **The cache lives in `CLAUDE_PLUGIN_DATA`** (`~/.claude/plugins/data/<id>/`), which the plugins docs give for caches and which survives plugin updates ([plugins reference](https://code.claude.com/docs/en/plugins-reference)). Outside Claude Code, the cache goes to `$XDG_CACHE_HOME/skrymer-ai`.
- **A cache that can't be read is empty, and one that can't be written is skipped.**
- **It logs a `preflight` event** to the issue's event log (ADR 0043), in the session the hook input names: whether it warned, and the command, plugin or `core` each line is about. Logging fails open like the rest.

## Considered options

- **Install what is missing.** The fixes write outside the project: apt, Homebrew, the Docker daemon, a global browser cache. They are the user's call (ADR 0025).
- **Run the probes at session start.** `docker info` and a pnpm resolve can take seconds each. They would slow every session, though only the sign-off needs them.
- **Block the session on a gap.** A missing language server leaves a plugin idle. It doesn't break the project, and a session that won't start can't fix it.
- **Leave the check to each gate.** That is what the sign-off did before this change: the build and the agents ran before the gap showed.
- **Put the check in `session-context.mjs`.** That hook already carries the tracker and the domain. A separate script and hook entry keep each one's failures apart.
