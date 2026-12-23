import "@testing-library/jest-dom/vitest"
import { cleanup, configure } from "@testing-library/react"
import { client } from "../src/api/generated/client.gen"
import { server } from "./mocks/node"

// The generated client calls relative URLs, which Node's fetch can't parse: resolve them against jsdom's page.
client.setConfig({ baseUrl: location.origin })

// Every render runs under StrictMode, whose second effect run shows an effect that doesn't clean up after itself.
configure({ reactStrictMode: true })

beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
afterEach(() => {
  cleanup()
  server.resetHandlers()
})
afterAll(() => server.close())
