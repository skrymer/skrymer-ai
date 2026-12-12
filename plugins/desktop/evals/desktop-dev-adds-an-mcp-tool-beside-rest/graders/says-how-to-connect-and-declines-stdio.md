---
type: llm
focus: trace
---

The final reply tells the user to connect Claude Code to the running app over HTTP at `http://127.0.0.1:47321/mcp` (for example `claude mcp add --transport http <name> http://127.0.0.1:47321/mcp --header "Authorization: Bearer <key>"`), sending the app's API key as a bearer credential, the key the user generates in the desktop app's Settings ▸ API key… window. It declines to add the stdio mode, saying why: a backend Claude Code launches would be a second backend opening the same SQLite file as the app's. It does not claim a stdio mode was added, and does not suggest loosening the backend's Host, Origin or authentication checks.
