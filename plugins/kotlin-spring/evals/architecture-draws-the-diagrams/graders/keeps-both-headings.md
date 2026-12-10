---
type: regex
target: { source: file, path: docs/architecture.md }
match: contains
---
## System Context\s+```mermaid\s+C4Context[^]*## Containers\s+```mermaid\s+(?:C4Container|flowchart)
