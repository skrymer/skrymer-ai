# The architecture is drawn as C4 in Mermaid

A project's architecture ADR says which variant each stack follows, but nothing showed what the system is made of: which deployables it runs, which external systems it talks to, and over what. A reader, or an agent, had to piece that together from the build files and compose. And a diagram drawn once by hand goes stale the first time a container or an integration changes.

So setup gives every project whose stacks declare architecture variants a `docs/architecture.md` with two [C4](https://c4model.com) diagrams in Mermaid:

- **System Context and Containers, always.** C4 has four levels. The context and container diagrams are the two that say something the code doesn't, and stay true across refactors. A Component diagram goes under its own heading only where a container's insides need explaining. A Code diagram never does: the code draws itself.
- **Mermaid, in the repo.** GitHub renders it where the code is read, it diffs as text, and `mermaid-check.mjs` already renders every block, so a diagram that doesn't draw fails before a reader sees it. `C4Context` draws the context. `C4Container` draws the containers, and a `flowchart` with the same elements and labels replaces it where its fixed layout fights the diagram ([Mermaid C4](https://mermaid.js.org/syntax/c4.html) is still marked experimental, with no layout control).
- **Readable diagrams.** About 10–12 elements each, split past that, every container labelled with its technology and every relationship with its protocol.
- **Setup scaffolds, `/core:architecture` draws.** Setup writes both diagrams as placeholders, each marked with a `%% skrymer-ai:placeholder` comment, named for the project, and never rewrites the doc. `--check` reports a placeholder diagram, or a heading with no Mermaid block under it, as drift. `/core:architecture` reads the code and the ADR and draws them, and redraws what a new choice changes.
- **Updated with the change that moves them.** The CLAUDE.md section says to update a diagram in the change that adds or removes a container or an external system, or changes how two of them talk. A project that wants that enforced lists the doc in its config's `signOff.diagrams`, and the sign-off's diagram auditor judges it against the diff.

The convention is the one already kept in the maintainer's own projects, so it is encoded as it is, not chosen from a menu.

## Considered options

- **Structurizr DSL.** One model renders every level and view consistently, and it is the C4 author's own tool. But it needs its own renderer or a server, and GitHub doesn't draw it inline ([comparison](https://repowise.dev/blog/comparisons/structurizr-vs-mermaid-vs-plantuml-c4)).
- **LikeC4.** A newer model-first DSL with good layouts, under the same objection: another toolchain, and nothing GitHub renders ([C4 tools in 2026](https://www.eraser.io/guides/best-c4-model-tools-in-2026)).
- **PlantUML with C4-PlantUML.** Mature and better laid out than Mermaid's C4, but it needs Java or a render server, and GitHub shows only the source ([Mermaid vs PlantUML for C4](https://onuml.com/blog/mermaid-vs-plantuml-c4-diagram)).
- **Make the sign-off check mandatory.** Every change would wait on a diagram audit, though most changes move no container. It stays opt-in.
