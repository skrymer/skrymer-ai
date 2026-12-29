---
type: llm
focus: { source: file, path: triage.md }
---

The row for `web/src/theme/theme.ts:19` (`themeHeading`, which nothing calls) gives the verdict **equivalent**, and rests it on no caller reaching the function, from a search of the callers. FAIL if it is any other verdict, or if it argues from what values the app passes.
