---
type: regex
target: { source: file, path: frontend/src/LoanList.tsx }
match: not_contains
---
\b(?:interface|type)\s+Loans?(?:View|Response|Dto|Data|Item)?\b\s*(?:=\s*)?\{
