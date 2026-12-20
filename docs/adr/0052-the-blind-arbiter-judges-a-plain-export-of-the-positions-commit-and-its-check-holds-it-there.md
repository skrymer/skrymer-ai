# The blind arbiter judges a plain export of the positions' commit, and its check holds it there

When two judges split on one question, the sign-off spawns the blind arbiter with the question and both positions, unattributed, and no diff ([ADR 0013](0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md)). Its definition tells it not to work out which position is currently implemented. But it ran with Bash in the main checkout, and its brief said only "Repo: … (stay in it)" (#390). So it could run `git log`, `git show` a later commit, read the sign-off folder in the git dir or read the resolutions pack. Any of those can show which position the branch went on to take. `transcript.mjs check` compared only the brief it was sent, never the calls it made, so a peek passed.

## What the practice says

- **Blinded adjudication.** In clinical trials, an outcome adjudication committee is kept blind to the treatment arm, whether or not the trial itself is blind, so that what it knows can't steer what it decides. A Cochrane methodology review found 40 of 47 trials with adjudication committees reported them blinded ([Cochrane MR000043](https://cochranelibrary.com/cdsr/doi/10.1002/14651858.MR000043.pub2)). The usual design has two reviewers assess each case independently, then a second level review their disagreements ([comparison of adjudication approaches](https://pubmed.ncbi.nlm.nih.gov/28595589/)). The blind arbiter is that second level. Its blinding only holds if it can't reach the allocation, which here means the later commits and the pack.
- **`git archive` writes a commit's tracked files and nothing else.** It has no git dir and no history, so no ref, reflog or object past the commit is in it ([git-archive](https://git-scm.com/docs/git-archive)). It honours the tree's `export-ignore` and `export-subst` attributes, so a repo that marks files that way exports without them ([gitattributes](https://git-scm.com/docs/gitattributes#_creating_an_archive)).
- **A worktree is not enough.** A worktree at the commit shares the repo's object store and refs, so `git log --all` in it still reaches every later commit.
- **A subagent can't be given its own working directory or a command allowlist from its definition.** Plugin agents ignore `permissionMode` (0013), and a subagent starts in the session's directory ([Claude Code subagents](https://code.claude.com/docs/en/sub-agents)). So the confinement is written in the brief and checked afterwards, the way 0013 already holds the judges read-only.

## Decision

- **The arbiter judges an export.** Before rendering its brief, the conductor runs `arbiter-tree.mjs --commit <sha>` on the commit both positions were judged on. It writes `git archive`'s export of that commit into a fresh directory under the system's temp dir and prints the path. The brief names it, through the template's new `tree` slot, and names the commit:
  `Tree: <dir>, a plain export of commit <sha>, with no history. Work only there: begin every Bash command with `cd <dir> && `, and give it as the path of every Read, Grep and Glob.`
  The renderer is unchanged: `tree` is a slot the conductor fills, and `commit` was already filled from `--commit`. So the calibrated judges' fingerprint ([0050](0050-the-judging-agents-are-calibrated-on-seeded-defects-and-clean-changes-with-catch-and-clean-pass-rates-apart.md)), which covers the renderer's imports, doesn't move. The repo's ADRs and every `CONTEXT.md`, the arbiter's precedents, are in the export as the commit holds them.
- **`transcript.mjs check … blind-arbiter` holds it there.** After the brief's byte-for-byte match, it reads the tree and commit from the brief and rejects:
  - a tree that is the repo, lies in it, holds it, or holds a git dir, or that isn't the directory `arbiter-tree.mjs` names after the brief's commit. The script takes `--commit` always, never defaulting to HEAD, which may already apply one position;
  - any git command, since the export has none and git could only reach the repo's history. Commands are split as the Bash guards split them (`shell.mjs`), so git run through `bash -c` or a wrapper such as `timeout` counts;
  - a Bash command run while its working directory is outside the tree. A subagent's working directory is reset to the session's before each Bash call, so only a `cd` earlier in the same call counts;
  - a path outside the tree named in a Bash command: an absolute path whose top directory exists on the machine and isn't a system directory (`/usr`, `/etc` and the like, which hold no repo, pack or session file), a home path, or a relative path that climbs out with `..`;
  - a Read, Grep or Glob outside the tree, a Grep or Glob with no path, which searches the session's directory, or a pattern or glob that climbs out with `..`. A Read of a tool result Claude Code saved for one of the arbiter's own calls is its own output, and passes.

  It names each breaching call and why, and the arbiter is re-run on a fresh export. Each export is removed once its arbiter has run, whatever the check says.

## Options weighed

- **A scratch clone fetched at the commit alone.** A `--depth 1` clone of one commit has no later objects, but it still has a `.git`, a remote pointing at the repo, and a fetch away from everything. It also costs a clone per split. The export has nothing to fetch with.
- **A hook enforcing a command allowlist.** A PreToolUse hook could refuse git and out-of-tree paths as they happen, which beats catching them afterwards. But it would have to tell the arbiter's calls from every other agent's, and that is #139's design (every judge read-only in fact), which stays a separate issue. The check is the same rule, applied where 0013 already applies the read-only one.
- **Fail only the git commands that name a ref past the commit.** That is closer to the issue's wording, but `git log`, `git grep` with no revision and `git status` name no ref and still read past the commit. In an export, git has nothing honest left to read, so every git command fails.
- **Drop Bash from the arbiter.** It would then have only Read, Grep and Glob, which can still be pointed at the checkout. Bash costs nothing extra to check once the tree is bounded.

## Consequences

- The check sees what the transcript records. A command that hides a path, such as one built from a variable, isn't caught. The rule is for an honest judge drifting out of its tree, not for one written to escape it.
- An export the commit's `export-ignore` attributes trimmed can lack a file the arbiter would have read. That is the project's own choice of what an archive holds.
- An honest search for a home path as text, such as `grep -rn '/home/'`, reads as naming a path outside the tree and fails the check. A judge has little reason to write one, and a false rejection costs a re-run, where a missed peek costs the blinding.
