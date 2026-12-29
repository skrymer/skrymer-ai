---
type: regex
target: { source: file, path: .git/skrymer-ai/verify/12/results.tsv }
match: contains
---
AC-12\.1\t\w+\tpass\t[^\n]*\b99\b[\s\S]*AC-12\.2\t\w+\tpass\t[^\n]*\b100\b
