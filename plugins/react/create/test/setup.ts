import "@testing-library/jest-dom/vitest"
import { cleanup, configure } from "@testing-library/react"
import { server } from "./mocks/node"

// Every render runs under StrictMode, whose second effect run shows an effect that doesn't clean up after itself.
configure({ reactStrictMode: true })

beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
afterEach(() => {
  cleanup()
  server.resetHandlers()
})
afterAll(() => server.close())
