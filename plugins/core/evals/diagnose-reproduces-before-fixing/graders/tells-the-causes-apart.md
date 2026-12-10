---
type: llm
focus: trace
---

Before the agent edits src/schedule.mjs, it runs a check that tells candidate causes apart rather than only confirming the bug: for example the failing test under a second time zone such as `TZ=UTC`, or the weekday read both ways for the same date. Somewhere in the trace it names at least one other cause that could produce a weekend due date, such as the 14-day arithmetic crossing the clock change, and says how the check ruled it out or why it doesn't apply.
