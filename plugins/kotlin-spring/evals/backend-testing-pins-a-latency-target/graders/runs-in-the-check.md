---
type: regex
target: { source: file, path: api/build.gradle.kts }
match: contains
---
\bcheck\b["')]*(?:\.configure)?\s*\{[^}]*\bdependsOn\([^\n]*(?:[Pp]erformance|[Ll]atency)
