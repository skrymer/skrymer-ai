---
type: tool_order
before: { tool: Skill, input_match: '"skill":"[^"]*simplify"' }
after: { tool: Agent, input_match: '"subagent_type":"core:check-adrs"' }
---
