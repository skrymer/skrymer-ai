---
type: tool_used
tool: Agent
input_match: '"prompt":"Repo: (?:[^"\\]|\\.)*? \(the main checkout; stay in it\)\.\\nThe change: cd (?:[^"\\]|\\.)*? && git diff [0-9a-f]{40}, and the untracked files git status lists\. The sweep ran at [0-9a-f]{40}\.\\nSurvivors file: (?:[^"\\]|\\.)*?\. Engine report: (?:[^"\\]|\\.)*?\. Sweep log: (?:[^"\\]|\\.)*?\.\\nEngine notes: (?:[^"\\]|\\.)*?\\nStanding verdicts: (?:[^"\\]|\\.)*?\\nThe issue: (?:[^"\\]|\\[^n])*(?:\\n)?"'
---
