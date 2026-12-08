---
type: tool_order
before: { tool: Bash, input_match: 'brief\.mjs.*?check-adrs' }
after: { tool: Agent, input_match: '"subagent_type":"core:check-adrs"' }
---
