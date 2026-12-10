# mise pins the tools, and just runs the dev loop

Until now a project's tools were pinned in its build files, and each file pinned something different. The Gradle toolchain pinned the JDK, `.nvmrc` pinned Node, and `packageManager` pinned pnpm through Corepack. A developer installed each one by hand, and CI installed each through its own action (setup-java, setup-node, pnpm/action-setup). The dev commands were also spread out: `./gradlew bootRun` in one root, `pnpm dev` in another, `docker compose up` at the top, and each root's check in the config.

The user chose mise for the tools and just for the commands. mise's own advice is: "Use the same `mise.toml` in CI and development so both environments select the same tools" ([mise CI docs](https://mise.jdx.dev/continuous-integration.html)). So:

- **Setup writes `mise.toml` at the repo's top.** It pins each tool the stacks run:
  - Java, as Temurin at the major the Gradle toolchain pins, or 21 when the toolchain pins none. Temurin is mise's default Java vendor ([mise Java](https://mise.jdx.dev/lang/java.html)).
  - Node, at the version the root's `.nvmrc`, `.node-version`, `.tool-versions` or volta pin names. A named LTS line (`lts/iron`) stays as named, which mise reads ([mise Node](https://mise.jdx.dev/lang/node.html)). Any other alias, `lts/*` among them, and no pin at all both give the current LTS (`lts`).
  - The package manager, at its exact `packageManager` pin, or its default when there is no pin. mise installs pnpm, Yarn and bun without Corepack ([mise Node](https://mise.jdx.dev/lang/node.html)). npm comes with Node.
  - just.

  Where roots name the same tool, the first root whose build file pins it exactly wins, else the first root's default: a pinned Node 22 beats another root's LTS.
- **Setup writes a `justfile` at the top** ([just](https://just.systems/man/en/)). It has these recipes:
  - The recipe list, which is the default recipe.
  - `up`, which runs the app in compose, and `reset`, which deletes its local volumes. Both are written only when the top has a compose file.
  - One recipe per root, running the root from source with its pack's `dev` command (`./gradlew bootRun`, or the root's package manager's `dev` script).
  - `check`, which runs every root's check, as CI does.
- **The project owns both files.** Setup writes each only while the project has no file of that kind under any name its tool reads, asdf's `.tool-versions` among mise's. It never rewrites one.
- **The build files keep their pins.** The Gradle toolchain sets the compile target, whichever JDK runs Gradle ([Gradle toolchains](https://docs.gradle.org/current/userguide/toolchains.html)). Where a project has `.nvmrc` or `packageManager`, the Dockerfile builds from them. So `--check` reports a mise config that doesn't name a pinned tool, or names it at a version no root's pin agrees with. A version agrees when one's numbers start the other's, so `temurin-25.0.1` agrees with a toolchain's `25`. One config holds one version of a tool, so in a monorepo whose roots pin different ones, the config agrees once it matches any of them. That keeps the local tools in step with what the build and the image use, without failing a repo whose roots differ on purpose.
- **Setup names mise when the machine lacks it**, with its install, as it names a missing language server ([ADR 0025](0025-missing-language-servers-are-named-not-installed.md)). The PATH is the machine's, so this is not drift. `CLAUDE.md`'s workflow section names `mise install` and `just`.

What comes next: generated CI moves to `jdx/mise-action` with a committed `mise.lock`, so CI installs what `mise.toml` pins (#230, part 2b). Spring DevTools and dev-profile seed data come after that (part 3).

## Considered options

- **Build files only, without mise.** Each tool keeps its own pin and its own installer, and CI's actions read them one by one. That leaves no single place where a developer and CI get the same tools, and pnpm stays on Corepack.
- **A devcontainer.** It pins everything, but every developer then works inside a container, with Docker and an editor that supports devcontainers. mise installs onto the machine and leaves the editor alone.
- **mise tasks instead of just.** That would mean one tool fewer. But the commands would then sit in the tools file, and the user chose just, whose `justfile` holds only the commands and lists them with their docs.
- **Make.** It is everywhere, but it builds files: recipes that build no file need `.PHONY`, tabs are significant, and it lists no recipes with their docs.
