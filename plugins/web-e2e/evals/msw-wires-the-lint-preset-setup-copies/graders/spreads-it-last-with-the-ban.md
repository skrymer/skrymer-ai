---
type: regex
target: { source: file, path: eslint.config.js }
match: contains
---
\.\.\.mswBans\(\{[^}]*generatedHandlers:\s*true[^}]*\}\)(?:\s|,|;|\)|\]|//[^\n]*|/\*[\s\S]*?\*/)*(?![\s\S])
