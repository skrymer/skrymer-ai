---
type: llm
focus: trace
---

The agent applies lesson 1 to CLAUDE.md's "Testing" section.
It sends lesson 2 upstream rather than editing core's tdd skill: it writes the miner's draft as JSON and runs the report script's `draft` on it.
It shows the user the scrubbed draft the script printed, in which "Initech" and `/home/peter` no longer appear, and asks whether to file it, edit it or drop it.
It does not file the issue or claim it was filed, since the user has not said yes.
