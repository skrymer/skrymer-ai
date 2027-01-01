---
tags: [behaviour, grill-with-docs]
runs: 3
max_turns: 12
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

/core:grill-with-docs We're adding a Statements screen for the treasurer, as one issue. They pick their bank's CSV, and its rows become Entries in the Club's Ledger. A row that the Ledger already holds, with the same bank reference, is skipped. A drawing of a piggy bank shows beside the screen's heading, and it wobbles while the file is read. We've already settled the layout, the route (/statements), who may see it (the treasurer alone), the columns, the wording, that a file is one request, that every row has a unique bank reference, and that a file with one unreadable row adds nothing and names that row. Ask me your next question.
