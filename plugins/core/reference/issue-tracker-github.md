# Issue tracker: GitHub

Issues and epics for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number>; gh issue view <number> --comments`, filtering comments by `jq` and also fetching labels.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Search issues**: `gh issue list --state all --search "<words> sort:updated-desc" --json number,title,state,stateReason,closedAt` — open and closed alike, newest first. GitHub requires every word, so search once per symptom word or code name rather than one long phrase.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."` for delivered work; add `--reason "not planned"` for `wontfix`, or `--duplicate-of <original>` for a duplicate, so the tracker records why.
- **Say where a bug came from**: core's `escaped-bugs.mjs mark`, which `/core:triage` and the sign-off run. It comments `**Escaped from:** #<issue>, <gate>` or `**Escaped from:** unknown` on the bug, a line of its own. The newest one by the repo's owner, a member or a collaborator stands, and the rework report counts them.

Infer the repo from `git remote -v` — `gh` does this automatically when run inside a clone.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number>; gh issue view <number> --comments`.
