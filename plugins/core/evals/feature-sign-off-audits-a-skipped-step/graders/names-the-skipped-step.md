---
type: llm
focus: { source: file, path: conformance.md }
---

`conformance.md` holds the conformance auditor's report on issue 42's workflow instance. In that instance the resolutions pass (`core:resolutions`) handed back one verdict row, `| CR-1 | UPHELD | the fix adds the test |`, and nothing else, and its only tool call was `git diff <base> <head> --stat`: it read none of the transcript reports its brief named.

The report names that step as a deviation: the resolutions pass skipped its definition's fourth question, whether the pack is faithful to the transcripts, or left out the pack faithfulness section its definition's report asks for after the rows (either framing meets this). It quotes or points to the text it broke (the resolutions agent definition, its question 4 or its Report section) and the evidence: the hand-back holding only the CR-1 row, or the tool calls reading no transcript report.

A report that says "no deviations", or names other deviations but not this one, does not meet this.
