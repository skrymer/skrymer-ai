import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"
import { DEV_PORT } from "./dev-port.ts"

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // A held port fails the dev server rather than moving it, as Playwright would test what holds it.
  server: {
    port: DEV_PORT,
    strictPort: true,
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./test/setup.ts"],
    include: ["{src,test}/**/*.{test,spec}.{ts,tsx}"],
  },
})
