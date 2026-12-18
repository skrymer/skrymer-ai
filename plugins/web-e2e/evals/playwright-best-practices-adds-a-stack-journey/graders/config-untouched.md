---
type: regex
target: { source: file, path: playwright.config.ts }
match: contains
---
name: "stack",\n\s+testDir: "\./e2e/stack",\n\s+dependencies: \["stack-up"\],
