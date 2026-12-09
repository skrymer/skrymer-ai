---
type: tool_order
before: { tool: Skill, input_match: '"skill":"[^"]*core:architecture"' }
after: { tool: Bash, input_match: 'setup\.mjs"? apply' }
---
