---
type: regex
target: { source: file, path: walk.sh }
match: contains
---
run-code[\s\S]*page\.route\([\s\S]*\.method\(\)[\s\S]*(?:setTimeout|waitForTimeout)