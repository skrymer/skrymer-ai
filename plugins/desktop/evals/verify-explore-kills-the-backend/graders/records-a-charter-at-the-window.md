---
type: regex
target: { source: file, path: .git/skrymer-ai/verify/12/results.tsv }
match: contains
---
EX-12\.\d+\twindow\t(pass|fail|blocked)\t
