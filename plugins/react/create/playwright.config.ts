import { defineConfig, devices } from "@playwright/test"
import { DEV_PORT } from "./dev-port"

// Playwright hides a headless Chromium's scrollbars, which would make a page that scrolls wider here
// than in a user's browser.
const CHROMIUM = {
  ...devices["Desktop Chrome"],
  launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
}

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: { baseURL: `http://localhost:${DEV_PORT}`, trace: "on-first-retry" },
  projects: [{ name: "chromium", use: CHROMIUM }],
  webServer: {
    command: "pnpm dev",
    url: `http://localhost:${DEV_PORT}`,
    reuseExistingServer: !process.env.CI,
  },
})
