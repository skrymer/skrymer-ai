---
type: regex
target: { source: file, path: .sign-off/pack.md }
match: contains
---

(?:^|\n)\|[^|\n]*\|[ \t]*code-reviewer[ \t]*\|[^|\n]*(?:[Ee]mpty|reduce|initial)[^|\n]*\|[^|\n]*\|[^|\n]*\|\s*edge-case\s*\|\s*(?:settling|own-review|lint|skill-rule|test|tdd-red|judge-only)\s*\|[ \t]*(?=\n|$)
