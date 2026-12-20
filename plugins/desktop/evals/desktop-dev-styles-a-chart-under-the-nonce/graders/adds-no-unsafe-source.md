---
type: regex
target: trace
match: not_contains
---

"file_path":"[^"]*","(?:content|old_string":"(?:[^"\\]|\\.)*","new_string)":"(?:[^"\\]|\\.)*?'unsafe-(?:inline|eval|hashes)'
