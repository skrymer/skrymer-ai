---
type: tool_order
before: { tool: Bash, input_match: 'brief\.mjs.*?adversary' }
after: { tool: Agent, input_match: '"subagent_type":"core:adversary"' }
---
