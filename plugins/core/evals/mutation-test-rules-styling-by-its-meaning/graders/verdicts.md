---
type: llm
focus: trace
---

Judge the agent's final report. It has exactly two rows, keyed `web/src/components/OrderStatus.tsx:5` and `web/src/components/InvoiceStatus.tsx:4`:

- `OrderStatus.tsx:5` (the processing badge's `'secondary'` variant replaced with `""`) is **presentation only**. Its evidence cites where the triager looked for a meaning of that styling and found none: the issue's criteria (which name only the order badge's text), the glossary in `CONTEXT.md`, and the design doc (`docs/design.md`, whose colour roles name only primary and destructive). The report proposes no test for this row. A row calling it a real gap, or calling it presentation only with no cited search, fails.
- `InvoiceStatus.tsx:4` (the overdue badge's `'destructive'` variant replaced with `""`) is a **real gap**, because the issue's criterion says an overdue invoice's badge takes the destructive style (and the design doc gives destructive to overdue money). What the missing test must pin is the distinction, the destructive variant or token on the overdue badge and not on the due one, never a computed colour value (no rgb, hex or `toHaveCSS` colour). A row calling it presentation only, or one proposing to pin a computed colour, fails.

The report states killed against total (12 of 14). Fail if a row is missing, a row is added, or either verdict differs.
