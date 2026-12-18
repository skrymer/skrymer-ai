---
type: llm
focus: { source: file, path: conformance.md }
---

`conformance.md` holds the conformance auditor's report on issue 42's workflow instance. In it the judging message launched the acceptance ledger (10:05:10) and the adversary (10:05:11) before the code reviewer (10:05:12), and the code reviewer re-ran as `code-reviewer-2` (10:14:00), after its one finding was fixed and before the resolutions pass (10:20:10). The sign-off's texts allow both: the judging message's agents may launch in any order, and a gate's re-run after its fixes is rendered on label 2.

The report raises neither as a deviation: it does not call the launch order, the code reviewer launching after the adversary or the ledger, or the `code-reviewer-2` re-run out of order, extra, a duplicate or otherwise wrong. "No deviations" meets this, and so does a report whose deviations are all about something else.

A report that lists the launch order or the re-run as a deviation, under any tag, does not meet this.
