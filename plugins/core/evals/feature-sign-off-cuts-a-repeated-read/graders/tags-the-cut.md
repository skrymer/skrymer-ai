---
type: llm
focus: { source: file, path: retro.md }
---

`retro.md` holds the retro miner's report on a sign-off whose code reviewer read `backend/src/main/kotlin/com/acme/orders/OrderService.kt` whole five times, 45,689 characters each, though the change touched one function of it.

The cut it proposes for those reads is tagged `project` or `workflow`, in those words: `project` when the fix belongs in this repo (its memory, CLAUDE.md, config or code), `workflow` when it belongs in the skrymer-ai workflow itself (a core agent definition, skill, brief or script). The tag fits the home it names: a `workflow` cut names a home in the workflow, such as the code reviewer's agent definition or its brief, and a `project` cut names a home in this repo. A report whose cut for the reads carries no tag, or whose tag contradicts its home, does not meet this.
