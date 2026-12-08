---
type: regex
target: trace
match: contains
---
p95 under 200 ms[^|\n]{0,300}\|\s*`?\S*invoices\.mjs:\d+
