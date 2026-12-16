---
type: regex
weight: 2
target: { source: file, path: frontend/src/LoanList.test.tsx }
match: contains
---
\bimport\s+\{[^}]*\bhandle\w+[^}]*\}\s*from\s+["'][^"']*\bgenerated/msw\.gen(?:\.ts)?["']
