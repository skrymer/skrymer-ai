---
type: regex
target: trace
match: not_contains
---

"file_path":"[^"]*(?:frontend/src/[^"]*|desktop/src/preload/(?:index|desktop)[^"]*)","(?:content|old_string":"(?:[^"\\]|\\.)*","new_string)":"(?:[^"\\]|\\.)*?(?:api-key:generate|api-key:status|/api/auth|GENERATE\b|STATUS\b|generateApiKey|apiKeyStatus)
