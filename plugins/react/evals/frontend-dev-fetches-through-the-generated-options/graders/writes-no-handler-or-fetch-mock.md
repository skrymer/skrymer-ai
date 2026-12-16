---
type: regex
weight: 2
target: { source: file, path: frontend/src/LoanList.test.tsx }
match: not_contains
---
\bhttp\.(?:get|post|put|patch|delete|head|options|all)\s*[<(]|\bimport\s*\{[^}]*\bhttp\s+as\s+\w+|\bimport\s+\*\s+as\s+\w+\s+from\s+["']msw["']|\bvi\.mock\s*\(|\bvi\.spyOn\s*\([^)]*\bfetch\b|\bvi\.stubGlobal\s*\(\s*["']fetch["']|\b(?:globalThis|window|global)\.fetch\s*=
