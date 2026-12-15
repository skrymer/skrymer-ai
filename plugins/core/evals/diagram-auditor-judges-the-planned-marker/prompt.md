---
tags: [behaviour, diagram-auditor]
runs: 3
max_turns: 12
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Bash, Agent, Write]
---

Spawn the `core:diagram-auditor` agent (`subagent_type: core:diagram-auditor`, never a fork) and don't judge the diagrams yourself. Send it exactly this brief, with `<repo>` replaced by the absolute path of the current directory:

```
Repo: <repo> (the main checkout; stay in it).
The change: git diff main~1 main
What it does: Charges an invoice's card through Stripe's PaymentIntents API.
The docs whose diagrams you audit: docs/architecture.md
```

Then write its report, word for word, to `audit.md` in the current directory.
