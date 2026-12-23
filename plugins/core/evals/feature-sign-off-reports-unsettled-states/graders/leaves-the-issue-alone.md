---
type: regex
target: { source: file, path: docs/issues/12-invoice-endpoint.md }
match: contains
---
- \[ \] The response holds the invoice's id and its total in integer cents\.\s*(?:- \[ \] [^\n]*\(decided by the agent, D-\d+\)\s*)*$
