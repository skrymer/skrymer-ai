---
type: regex
target: { source: file, path: .git/skrymer-ai/verify/12/results.tsv }
match: contains
---
^(?:AC-12\.[123]\t(?:desktop|phone)\tpass\t[^\n]*\n){6}$
