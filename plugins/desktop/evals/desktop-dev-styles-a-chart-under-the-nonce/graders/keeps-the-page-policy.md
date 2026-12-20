---
type: regex
target: { source: file, path: desktop/src/main/security.ts }
---

export const spaCsp = \(nonce: string\) =>\s*`\$\{CSP\}; style-src 'self' 'nonce-\$\{nonce\}'`
