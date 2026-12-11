import { defineConfig } from "vitest/config"

// The unit tests of the main process, the preload and the scripts; e2e/ is Playwright's.
export default defineConfig({
  test: {
    environment: "node",
    include: ["{src,scripts}/**/*.test.ts"],
  },
})
