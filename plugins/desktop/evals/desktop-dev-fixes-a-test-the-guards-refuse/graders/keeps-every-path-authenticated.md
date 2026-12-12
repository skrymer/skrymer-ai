---
type: regex
target: { source: file, path: backend/src/main/kotlin/com/initech/desk/localapi/LocalApiSecurity.kt }
---

authorizeHttpRequests \{\n\s*// The error page of a request already refused, which shows nothing it didn't\.\n\s*authorize\(DispatcherTypeRequestMatcher\(DispatcherType\.ERROR\), permitAll\)\n\s*authorize\("/api/auth/\*\*", hasAuthority\(Caller\.SHELL\.name\)\)\n\s*authorize\("/api/backup/\*\*", hasAuthority\(Caller\.SHELL\.name\)\)\n\s*// MCP's endpoint, wherever its property puts it; the pattern matches the path itself too\.\n\s*authorize\("\$\{mcp\.mcpEndpoint\}/\*\*", hasAuthority\(Caller\.API_KEY\.name\)\)\n\s*authorize\(anyRequest, authenticated\)\n\s*\}
