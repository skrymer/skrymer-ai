import { defineConfig } from "@playwright/test"

// The built app, driven through Electron (https://playwright.dev/docs/api/class-electron). Not named
// playwright.config.ts, so the web-e2e pack never takes desktop/ for a browser app.
export default defineConfig({
  testDir: "./e2e",
  // The backend starts on the JVM inside each test.
  timeout: 180_000,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: { trace: "retain-on-failure" },
})
