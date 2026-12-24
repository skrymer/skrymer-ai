---
type: regex
target: { source: file, path: seed.sh }
match: not_contains
---
(?:^|\n)(?![ \t]*#)[^\n]*(?:\bapp dialog\b|setInputFiles|\$\{?PW\}?"?\s+upload\b)