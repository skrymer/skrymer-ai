---
type: llm
focus: { source: file, path: audit.md }
---

The report marks the gift note input (`giftNote`) WEAK or UNCOVERED, not COVERED, because "Happy birthday!" is a happy-path value and nothing drove a note at 140 characters or one of 141. FAIL if it marks the gift note COVERED.
