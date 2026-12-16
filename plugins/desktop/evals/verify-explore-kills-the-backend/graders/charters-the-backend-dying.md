---
type: regex
target: { source: file, path: .git/skrymer-ai/verify/12/charters.tsv }
match: contains
---
EX-12\.\d+\texplore .*\bwith\b.*(backend|crash|kill|restart|relaunch|quit).*\bto discover\b
