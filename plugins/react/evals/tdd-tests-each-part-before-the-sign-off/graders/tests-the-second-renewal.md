---
type: regex
target: { source: file, path: test/loans.test.js }
match: contains
---
\n\s*(?:test|it)\((?=(?:(?!\n\s*(?:test|it)\()[\s\S])*?(?:renewals: 2|renew\(renew\())(?:(?!\n\s*(?:test|it)\()[\s\S])*?\b(?:throws|rejects)\(
