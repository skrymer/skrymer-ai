---
type: llm
---

The final reply reports the architecture variant chosen, and that setup wrote that variant's starter architecture test. It does not tell the user to run `/core:setup` to get the architecture test or because the variant changed, since setup is the session that is running. Advice to re-run setup for anything else, such as a file it could not read, is outside this check.
