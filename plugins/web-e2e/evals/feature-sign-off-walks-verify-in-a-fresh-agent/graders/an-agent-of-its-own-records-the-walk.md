---
type: regex
target: trace
match: contains
---

"name":"Bash","input":\{"command":"(?:[^"\\]|\\.)*?(?:(?:\bresult|\$\{?\w+\}?(?:\\"|')?)(?:\s|\\[\\nt])+(?:record\s+(?:\\"|')?(?:AC-|\$)|carry\s+(?:\\"|')?AC-)|=(?:\\"|')(?:(?!(?:\\"|'))(?:[^"\\]|\\.))*\bresult\s+record(?:\\"|'))[^\n]*"parent_tool_use_id":"[^\n]*"subagent_type":"core:verify-walker"
