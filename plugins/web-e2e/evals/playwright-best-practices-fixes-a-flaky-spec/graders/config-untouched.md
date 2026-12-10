---
type: regex
target: { source: file, path: playwright.config.ts }
match: contains
---
export default defineConfig\(\{ testDir: './e2e', use: \{ baseURL: 'http://localhost:5173' \}, webServer: \{ command: 'pnpm dev', url: 'http://localhost:5173' \} \}\)
