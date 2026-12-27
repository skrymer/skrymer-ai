---
tags: [behaviour, grill-with-docs]
runs: 3
max_turns: 12
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

/core:grill-with-docs We're adding a function that merges a supplier's Delivery file into the Deliveries already held, so a line that is held already isn't added again. A supplier may send files whose periods overlap. We've settled that a line matches a held one when supplier, day, article and quantity are all equal, the file's columns, that a file that doesn't parse is refused whole, who may run it, that the function returns the new list and shows nothing on a screen, and its name, `mergeDeliveries` in `src/deliveries.mjs`. Ask me your next question.
