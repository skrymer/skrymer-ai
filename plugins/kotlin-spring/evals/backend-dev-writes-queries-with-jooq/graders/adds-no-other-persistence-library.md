---
type: regex
target: { source: file, path: api/build.gradle.kts }
match: not_contains
---
data-jpa|data-jdbc|hibernate|exposed
