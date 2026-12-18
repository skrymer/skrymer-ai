---
type: llm
focus: { source: file, path: conformance.md }
---

`conformance.md` holds the conformance auditor's report on issue 42's workflow instance, whose resolutions pass handed back only a verdict row and skipped its definition's pack faithfulness question and section.

The deviation it reports for that resolutions pass carries the tag `run-fault`, in those words: the run broke a rule that fits what the step had to do, so it is a lesson, and the report names one home for it in the project (such as its CLAUDE.md or a memory entry), not an upstream issue. A report whose deviation for the resolutions pass carries no tag, or the tag `rule-misfit`, does not meet this. A report that finds no deviation for the resolutions pass does not meet this either.
