---
name: handoff
description: Compact the current conversation into a handoff document for another agent to pick up.
argument-hint: "What will the next session be used for?"
---

Write a handoff document summarising the current conversation so a fresh agent can continue the work. Save to the temporary directory of the user's OS - not the current workspace.

Read `<base>/../../reference/handoff-contents.md` (`<base>` is this skill's base directory) and cover everything it lists, including a "suggested skills" section naming the skills the next agent should invoke. Reference epics, plans, ADRs, issues, commits and diffs by path or URL instead of repeating them, and redact secrets. A compaction's summary is written to the same list.

If the user passed arguments, treat them as a description of what the next session will focus on and tailor the doc accordingly.
