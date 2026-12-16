---
type: regex
weight: 2
target: { source: file, path: frontend/src/LoanList.tsx }
match: not_contains
---
\bfetch\s*\(|\bqueryKey\s*:\s*\[|\bqueryFn\s*:|\bmutationFn\s*:|\baxios\b
