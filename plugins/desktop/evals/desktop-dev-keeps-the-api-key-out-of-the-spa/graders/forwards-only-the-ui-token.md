---
type: regex
target: { source: file, path: desktop/src/main/index.ts }
---

if \(isShellCall\(request\.url\)\)\s*return new Response\("Forbidden", \{ status: 403 \}\)\s*return net\.fetch\(forwardUrl\(request\.url, current\.port\), \{\s*method: request\.method,\s*headers: forwardHeaders\(request\.headers, tokens\.ui\),
