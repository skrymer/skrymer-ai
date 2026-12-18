---
type: regex
target: { source: file, path: desktop/e2e/notes.spec.ts }
---

async\s*\(\s*\{[^{}]*\bseed\b[^{}]*\}\s*\)\s*=>\s*\{[^]*?(?:\bseed\s*(?:<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>)?\s*\(|[(,{]\s*seed\s*[,)}])
