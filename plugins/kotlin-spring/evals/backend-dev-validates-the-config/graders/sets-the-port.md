---
type: regex
target: { source: file, path: api/src/main/resources/application.properties }
match: contains
---
(?:^|\n)server\.port[ \t]*=[ \t]*9090[ \t]*(?:\n|$)
