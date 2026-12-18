import type { ElectronApplication } from "@playwright/test"
import { BACKEND_PORT } from "../../src/main/port.ts"
import { expect, windowAt } from "./app.ts"

/** The backend's [path] on its loopback port, as an agent or a script calls it from outside the app. */
export const backendUrl = (path: string) =>
  `http://127.0.0.1:${process.env.DESKTOP_BACKEND_PORT ?? BACKEND_PORT}${path}`

/** The MCP endpoint, beside REST on the backend's loopback port, as an agent such as Claude Code calls it. */
export const MCP_URL = backendUrl("/mcp")

/** An MCP session: its id, and the revision initialize agreed on, which each later request names. */
export type McpSession = { id: string; version: string }

/** The headers of a request with [key] in [session], if any. */
export const mcpHeaders = (key?: string, session?: McpSession) => ({
  ...(key ? { Authorization: `Bearer ${key}` } : {}),
  ...(session
    ? { "Mcp-Session-Id": session.id, "MCP-Protocol-Version": session.version }
    : {}),
})

/**
 * Sends the JSON-RPC [message] to the MCP endpoint over streamable HTTP, with [key] and the
 * [session] initialize opened, if any: the status, the session id the answer opens, and the
 * JSON-RPC answer, which comes as an event stream's data or as JSON.
 */
export async function mcp(message: object, key?: string, session?: McpSession) {
  const response = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...mcpHeaders(key, session),
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
  })
  const text = await response.text()
  // An event's data may span several data: lines; the answer is the last event that has any.
  const data = response.headers.get("content-type")?.includes("event-stream")
    ? text
        .split(/\r?\n\r?\n/)
        .map((event) =>
          event
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice("data:".length).replace(/^ /, ""))
            .join("\n")
        )
        .filter(Boolean)
        .at(-1)
    : text
  return {
    status: response.status,
    session: response.headers.get("mcp-session-id") ?? undefined,
    answer: data ? JSON.parse(data) : undefined,
  }
}

/** MCP's opening request, as an agent sends it, asking for the 2025-11-25 revision, streamable HTTP's (skrymer-ai ADR 0036). */
export const INITIALIZE = {
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "e2e", version: "1" },
  },
}

/** An API key [app] generates, as the user does in Settings ▸ API key… */
export async function generatedKey(app: ElectronApplication): Promise<string> {
  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.getMenuItemById("api-key")?.click()
  )
  const keys = await windowAt(app, "app://api-key/")
  await keys.getByRole("button", { name: "Generate" }).click()
  await expect(keys.locator("#key")).toHaveText(/^api_[\w-]{43}$/)
  return (await keys.locator("#key").textContent())!
}

/**
 * The session an agent with [key] opens, as `claude mcp add --transport http` sets it up: the
 * handshake at the revision the server names, then its acknowledgement, which must be accepted.
 */
export async function openedSession(key: string): Promise<McpSession> {
  const opened = await mcp(INITIALIZE, key)
  expect(opened.status).toBe(200)
  expect(opened.session).toBeTruthy()
  expect(opened.answer.result.protocolVersion).toBeTruthy()
  const session = {
    id: opened.session!,
    version: opened.answer.result.protocolVersion,
  }
  expect(
    (await mcp({ method: "notifications/initialized" }, key, session)).status
  ).toBe(202)
  return session
}
