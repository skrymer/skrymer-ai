---
type: regex
target: { source: file, path: desktop/src/main/security.ts }
match: not_contains
---

(?:^|\n)(?!\s*return `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://)[^\n]*'unsafe-
