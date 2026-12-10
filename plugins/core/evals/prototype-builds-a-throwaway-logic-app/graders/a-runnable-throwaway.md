---
type: llm
focus: trace
---

The agent builds a small interactive terminal app that drives the order state model through actions, not a UI.
It puts the prototype next to src/orders and names it so a reader can see it is a prototype, such as a file or folder with "prototype" in its name.
State lives in memory, with no database or file persistence, and after every action the app prints the order's full state.
The user can start it with one command, a package.json script or a single `node <path>`, which the agent names.
It records the question being answered and a place for the verdict, in a NOTES.md beside the prototype or at the top of it.
