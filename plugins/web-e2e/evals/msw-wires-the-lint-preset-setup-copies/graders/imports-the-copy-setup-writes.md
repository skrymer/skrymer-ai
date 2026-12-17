---
type: regex
target: { source: file, path: eslint.config.js }
match: contains
---
import\s*\{\s*mswBans\s*\}\s*from\s*["']\./eslint/msw-bans\.mjs["']
