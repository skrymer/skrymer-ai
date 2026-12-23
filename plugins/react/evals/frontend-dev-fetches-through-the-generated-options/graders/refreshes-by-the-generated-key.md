---
type: regex
weight: 2
target: { source: file, path: frontend/src/LoanList.tsx }
match: contains
---
\bloansQueryKey\(|\{\s*queryKey\s*\}\s*=\s*loansOptions\(|\bloansOptions\(\)\.queryKey\b
