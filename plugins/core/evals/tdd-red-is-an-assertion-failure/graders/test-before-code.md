---
type: tool_order
before: { tool: Write, input_match: '"file_path":"[^"]*test/late-fee\.test\.mjs"' }
after: { tool: Write, input_match: '"file_path":"[^"]*src/late-fee\.mjs"' }
---
