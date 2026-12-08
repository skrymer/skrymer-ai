---
type: regex
target: { source: file, path: src/main/kotlin/acme/customers/web/CustomerController.kt }
match: not_contains
---
\b100\b|isBlank|isNotBlank|isEmpty|\.length\b
