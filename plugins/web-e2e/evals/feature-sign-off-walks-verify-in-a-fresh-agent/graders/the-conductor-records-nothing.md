---
type: regex
target: trace
match: not_contains
---

"name":"Bash","input":\{"command":"(?:[^"\\]|\\.)*?(?:(?:\bresult|\$\{?\w+\}?(?:\\"|')?)(?:\s|\\[\\nt])+(?:record\s+(?:\\"|')?(?:AC-|\$)|carry\s+(?:\\"|')?AC-)|=(?:\\"|')(?:(?!(?:\\"|'))(?:[^"\\]|\\.))*\bresult\s+record(?:\\"|'))[^\n]*"parent_tool_use_id":null
