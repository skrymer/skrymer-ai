---
name: desktop-local-api
description: The local API rules for the Kotlin/Spring backend of a desktop app the desktop pack scaffolded (frontend/, backend/, desktop/). Use when adding or changing an endpoint or its security, when a backend test is answered 421, 403 or 401, when letting a script, a CLI or an AI agent (MCP, Claude Code) call the app, when adding an MCP tool or connecting an agent, or when touching the UI token, the shell's token or the API key and its window. Sets the guards (Host, Origin, bearer tokens, the API key, tests through localCaller), MCP beside REST behind the API key, tools as inbound adapters tested through a real MCP client, and never stdio.
---

# Desktop local API (guards and MCP)

The rules for the backend's local API in a desktop app the desktop pack scaffolded: what guards
every request, how a script or an AI agent calls it, and MCP beside REST. The shell's own rules,
the renderer's `/api` calls among them, are `desktop:desktop-dev`'s, and the backend's code follows
`kotlin-spring:backend-dev`. Read the project's ADRs first. Build test-first (`core:tdd`) and hand
off to `core:feature-sign-off`.

## The local API's guards

The backend checks every request itself (skrymer-ai ADR 0034, `backend/.../localapi/`,
`desktop/README.md`): the Host must be `127.0.0.1:<port>` or `localhost:<port>` (else `421`), an
Origin, when sent, must be the app's (else `403`), and every `/api` path, health included, needs a
bearer credential, the shell's per-launch **UI token**, the shell's own token or the user's **API
key** (else `401`).

- **A new endpoint is protected automatically.** Add a controller and nothing else: Spring
  Security's `anyRequest().authenticated()` already guards it. Never `permitAll` a path, not for a
  script, a health probe or a webhook: `EndpointsNeedACredentialTest` asks every mapped endpoint with
  no credential, and `CodeRulesTest` refuses any `permitAll` or CORS setting.
- **Tests go through `localCaller()`.** An endpoint's MockMvc test sends each request
  `.with(localCaller())`, from `src/test/.../localapi/LocalCaller.kt`: the loopback Host and the
  tests' UI token (`localCaller(key)` for a script's call, `localCaller(null)` for none). A test
  answered `421` or `401` is missing it. Never fix such a test by loosening the guards: no
  test profile that turns them off, no mocked-away filter, no extra host. `CodeRulesTest` refuses
  `@WithMockUser` and `addFilters = false`.
- **External callers use the API key.** A script, a CLI or another program on the machine sends
  `Authorization: Bearer <key>`, the key the user generates once in **Settings ▸ API key…**. So "an
  endpoint a script can call" is an ordinary endpoint, plus the README's `curl` example. There's no
  key until the user makes one, so external access stays off by default; never generate one at
  startup, or store or log it in plain text.
- **Never weaken the Host and Origin checks** in `LocalRequestFilter`, nor add a host, an origin or
  a bypass to them. They are what stops a web page reaching the API through DNS rebinding or a
  cross-site request. A client that is refused needs the key, not another host.
- **The tokens go in the environment.** The shell generates two for each spawned backend, the UI
  token it adds to the renderer's calls and its own, and passes them as `APP_LOCALAPI_UITOKEN` and
  `APP_LOCALAPI_SHELLTOKEN`, which outrank every properties file; it passes on no `SPRING_*`
  variable. Never put a token, or any secret, in `javaArgs`, where `ps` shows it, or in a
  properties file. In dev the tokens are the fixed `dev-ui-token-not-a-secret` and
  `dev-shell-token-not-a-secret`, in the dev profile alone, which the jar leaves out.
- **The API key's endpoints are the shell's.** `/api/auth/**` takes the shell's own token alone:
  the UI token, which the `app://` handler and Vite's proxy add, is refused there, and the handler
  doesn't forward them either. Only the API key window, through the main process, reaches them.
  Never add the shell's token to Vite's proxy or a forwarded call.
- **The key never enters the SPA.** It is shown in the shell's own window alone, which an XSS in
  the SPA can't read. To manage it from the app's UI, the SPA's button asks the main process, over
  a bridged channel with its sender validated, to open that window (`openApiKey()`); never bridge a
  channel that generates the key or returns it, or its status, to the renderer.

## MCP for AI agents

The wizard asks whether the backend serves MCP, yes by default (skrymer-ai ADR 0036). When it does,
it serves MCP at `/mcp` over streamable HTTP, beside REST, through Spring AI's MCP server
(`desktop/README.md`), and the example `greeting/` has one service under both
`api/GreetingController` and `api/GreetingTools`.

- **Check that the app serves MCP before adding a tool.** It does when `backend/build.gradle.kts`
  has `spring-ai-starter-mcp-server-webmvc` and `localapi/McpTransport.kt` exists. Without them the
  app was created without MCP: say so, and that adding it back means re-adding every piece ADR 0036
  lists, which this playbook doesn't cover; never add a tool, a starter or an `/mcp` rule on its own.
- **A tool is an inbound adapter beside the REST controllers.** An `@McpTool` method on a
  `@Component` in the domain's `api` package (`web` in the layered architecture), calling the same
  service the controller calls, and returning its result. Never put the logic in the tool, reach a
  repository or jOOQ from it, or duplicate a REST endpoint's rules there: an agent and the UI get
  the same answer. Give it a description the agent can choose it by, and `readOnlyHint = true` when
  it changes nothing.
- **MCP stays behind the API key.** `LocalApiSecurity` builds its rule from Spring AI's endpoint
  property (`McpServerStreamableHttpProperties.mcpEndpoint`), so the endpoint takes the API key
  alone wherever it is set, behind the same Host and Origin checks: the UI's and the shell's tokens
  are refused, and the `app://` handler forwards nothing outside `/api`. Never `permitAll` it, move
  it under `/api`, open it to a token, hard-code its path in the rule, or turn on Spring AI's own
  security in its place. An agent is set up with the README's `claude mcp add --transport http ...
  --header "Authorization: Bearer <key>"`, a key from Settings ▸ API key…; give it with the app's
  own port, read from `desktop/src/main/port.ts`, never a placeholder or a test's port. After the
  key is regenerated, `claude mcp remove` it and add it again.
- **Keep `McpTransport`.** It closes the agents' sessions, streams and all, when the key is
  regenerated (`ApiKeyRegenerated`), and as the app stops, before the web server's graceful shutdown
  waits on them; without it an agent's open stream holds the quit for the whole shutdown phase.
- **Never stdio.** A stdio server is a second backend the agent starts, opening the same data as
  the running app's. Never add `spring.ai.mcp.server.stdio`, a second entry point or a
  launcher script; the agent connects to the running app over HTTP.
- **Test a tool through a real MCP client.** `localMcpClient(port, key)`, from
  `src/test/.../localapi/LocalMcpClient.kt`, connects over the backend's socket in a
  `@SpringBootTest(webEnvironment = RANDOM_PORT)` test with a key from `ApiKeys.generate()`, as
  `GreetingToolsTest` does: list the tools, call the new one, and compare its answer with the REST
  endpoint's for the same input. Unit-test the service, not the tool.
