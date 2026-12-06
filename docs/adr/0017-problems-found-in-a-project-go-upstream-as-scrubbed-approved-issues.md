# Problems found in a project go upstream as scrubbed, approved issues

A project that adopts the workflow finds problems in skrymer-ai itself: a hook that refuses a harmless command, a skill whose advice is wrong for the stack. The fix belongs here, since the project's copy of a plugin is Claude Code's cache, and an edit there is lost on the next update. So such a problem is filed as an issue on `skrymer/skrymer-ai`, labelled `needs-triage`, through `core`'s report script (`plugins/core/scripts/report.mjs`). The maintainer's triage decides its state, not the reporter.

This marketplace is public ([0001](0001-distributed-as-a-public-plugin-marketplace.md)), so a report must not identify the project it came from. The script scrubs the draft before the user sees it, and the user approves the exact text that is filed. The approved text is checked again before filing, and anything of the project left in it stops the filing, so an edit can't bring a name back. Nothing is filed without approval. When `gh` fails, the text is printed for the user to file by hand.

The scrub's terms come from the adopting project, because this repo's `leak-denylist.txt` never ships with the plugin and lists past consumers, not the current one. They are the project directory's name, the `origin` remote's groups and repo, a person's user name or a token in it, and for a self-hosted remote its host and registrable label (never a public provider's, or an IP), the `package.json` and Gradle `rootProject.name` names in the root and each stack root, the stack roots' names, and the config's `report.redact` terms for what none of these can know, such as a client's brand. Matching ignores case, as the leak check does. Paths go first: the project's own path becomes relative, any home directory (`/home/<user>`, `/Users/<user>`) `~`, and a stack root its pack's name, so a path keeps its folders and file kind and the repro still reads. skrymer-ai's own plugin, skill, agent and script names are never taken out, since the maintainer needs them to find the file.

A report is stamped with the version it was seen on: the commit of the marketplace checkout holding `core`, else `core`'s directory name in the plugin cache, which is the commit it was installed at, else "unknown". The plugins carry no version field.

## Considered options

- **Ship a denylist with the plugin.** It would only hold names known in advance, and listing a client's name in a public plugin is the leak itself.
- **Scrub after approval.** The user would approve text other than what is filed.
- **File without approval.** A wrong lesson or a missed term would go public with nobody having read it.
