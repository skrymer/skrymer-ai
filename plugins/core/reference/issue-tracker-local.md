# Issue tracker: Local Markdown

Issues and epics for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The epic is `.scratch/<feature-slug>/EPIC.md`
- Implementation issues are `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`
- Triage state is recorded as a `Status:` line near the top of each issue file (the label the session's skrymer-ai context maps to the role)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading
- Search issues with `grep -rilE "<word>|<word>|<code name>" .scratch/`, any word matching; a file whose `Status:` is the `wontfix` role's label is closed. A file records no delivery, so whether its fix has shipped is read from the history or the code

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.
