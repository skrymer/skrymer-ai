import { randomBytes } from "node:crypto"
import type { BackendMode } from "./settings.ts"

/**
 * The launch's two tokens (skrymer-ai ADR 0034): [ui], which the shell adds to each API call it
 * forwards for the renderer, and [shell], which it keeps for its own calls, health and the API
 * key's endpoints, which only it reaches. The renderer never sees either.
 */
export type Tokens = { ui: string; shell: string }

/**
 * The tokens in dev: the SPA's Vite proxy adds the UI's to each /api call, the shell sends its own
 * in attach mode, and the backend's dev profile accepts both. They are fixed and no secret: in dev
 * the proxy opens the API to any local process anyway. The proxy never carries the shell's, so the
 * renderer can't manage the key in dev either. A built app never sends them, and its backend, whose
 * jar has no dev profile, never accepts them.
 */
export const DEV_UI_TOKEN = "dev-ui-token-not-a-secret"
export const DEV_SHELL_TOKEN = "dev-shell-token-not-a-secret"

/**
 * The environment variables the spawned backend reads its tokens from: Spring binds them to
 * app.local-api.ui-token and app.local-api.shell-token, and they outrank every properties file.
 */
export const UI_TOKEN_ENV = "APP_LOCALAPI_UITOKEN"
export const SHELL_TOKEN_ENV = "APP_LOCALAPI_SHELLTOKEN"

/** A new token: 256 bits from the OS's secure random source, as hex. */
const newToken = () => randomBytes(32).toString("hex")

/** The tokens of the backend the shell runs in [mode]: new ones for each spawned backend, the dev tokens for just up's. */
export const tokensFor = (mode: BackendMode): Tokens =>
  mode === "attach"
    ? { ui: DEV_UI_TOKEN, shell: DEV_SHELL_TOKEN }
    : { ui: newToken(), shell: newToken() }

/** The Authorization header carrying [token] as a bearer credential (RFC 6750, section 2.1). */
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })
