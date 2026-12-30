---
type: regex
target: { source: file, path: test/loans.test.js }
match: contains
---
(?:renewals: 2|renew\(renew\()(?:(?!\ntest\()[\s\S])*?throws
