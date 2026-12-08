---
type: tool_order
before: { tool: Bash, input_match: 'brief\.mjs[^"]*design-reviewer' }
after: { tool: Agent, input_match: '"subagent_type":"core:design-reviewer"' }
---
