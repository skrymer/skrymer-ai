---
type: regex
target: { source: file, path: .sign-off/pack.md }
match: contains
---

(?:^|\n)\|[^|\n]*\|[ \t]*code-reviewer[ \t]*\|[^|\n]*(?:formatCents|price|[Dd]uplicat|[Rr]epeat)[^|\n]*\|[^|\n]*\|[^|\n]*\|\s*design\s*\|\s*(?:own-review|lint|skill-rule|test|tdd-red|judge-only)\s*\|[ \t]*(?=\n|$)
