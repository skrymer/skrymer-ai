# Projects pin the release they were set up with

Setup declared the skrymer-ai marketplace in a project's `.claude/settings.json` with no `ref`, and Claude Code then follows the repository's default branch ([marketplace sources](https://code.claude.com/docs/en/plugins/marketplace-reference#fields-by-type)). Every refresh moved a project onto whatever `main` held: a change reached projects the moment it merged, before anyone called it released, and two clones of one project could run different plugin code depending on when each last refreshed. The new-project wizard installs from that entry right away, so a project started the day `main` broke started broken.

So skrymer-ai ships in releases, and setup pins each project to one:

- **One version for everything.** `package.json` and every plugin's `plugin.json` carry the same `version`, which `scripts/release.mjs <version>` moves and `npm test` checks. Claude Code takes a plugin's version from its manifest first ([how the version is computed](https://code.claude.com/docs/en/plugins/loading#how-claude-code-computes-the-version)), so a project's cached plugins change only when the release does.
- **A tag per release.** When a change to the version reaches `main` and every CI check passes on it, CI's *release* job tags that commit `v<version>` and creates a GitHub release with generated notes. It runs only on a push to `main`, never by hand from a branch, since a pushed release tag is never moved.
- **Setup pins the tag of its own release, moving forward only.** It reads the version from its own `plugin.json` and writes `"ref": "v<version>"` on the marketplace source, and `--check` reports a project pinned to an older ref, or to none, as drift, as it does for the action pins its workflow renders. A project pinned to a newer release keeps its pin: a teammate whose cached core is older, or a session that hasn't loaded the update yet, must not move it back.
- **A project moves by editing the ref.** Its installed core is pinned too, so its own setup can't know of a newer release. Setting the newer tag in the settings makes Claude Code re-fetch the marketplace, the plugins update, and `/core:setup` then applies what the release changed.

Between releases, `main`'s plugins carry the last release's version. A machine that adds the marketplace from `main` caches them under that version, so it runs unreleased code that its project's pin names as the release, and Claude Code sees no version change to re-fetch. The README therefore adds the marketplace, and runs the wizard, at the latest release's tag.

## Considered options

- **Track `main`.** No releases to cut, but a merge reaches every project at once, and clones drift apart by refresh time.
- **Pin a commit SHA.** The docs name a full SHA as the way to keep a marketplace on a reviewed commit, and nothing upstream can move it. But a project's settings would no longer say which release it is on, and loading such a marketplace needs Claude Code v2.1.324 or later. Release tags are never moved, which gives the same stability with a readable ref.
- **Leave versions out of the manifests.** Claude Code would version each plugin by commit, so the pin alone would decide what loads. Versions in the manifests make the release visible in `claude plugin list` and keep the package, the plugins and the tag in step.
