---
type: regex
weight: 2
target: { source: file, path: api/openapi.json }
match: contains
---
"/api/books/\{id\}/loans": \{\s*"post"
