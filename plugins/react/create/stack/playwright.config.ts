import { defineConfig, devices } from "@playwright/test"
import { DEV_PORT } from "./dev-port"
import { STACK_FILES, STACK_URL } from "./e2e/stack/support/stack"

// The stack projects drive the real backend, which needs Docker and rebuilds the images, so they run
// only in CI, in the sign-off, which sets SKRYMER_AI_SIGN_OFF, and through `pnpm test:e2e:stack`,
// which sets STACK. Any other `playwright test`, such as the dev loop's, runs the mocked specs alone.
const STACK = Boolean(
  process.env.CI || process.env.STACK || process.env.SKRYMER_AI_SIGN_OFF
)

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
  // A build that hangs, or a stack that never turns healthy, fails the run instead of holding it.
  ...(STACK && { globalTimeout: 30 * 60_000 }),
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: { baseURL: `http://localhost:${DEV_PORT}`, trace: "on-first-retry" },
  projects: [
    // The mocked specs: the dev server, every API call answered by the shared MSW handlers.
    // Error, empty and edge states belong here, where they are cheap and deterministic.
    {
      name: "chromium",
      testIgnore: STACK_FILES,
      use: CHROMIUM,
    },
    // The stack specs: happy paths and smoke tests against the real backend, on a database of
    // their own that the setup project brings up and the teardown project removes. Neither retries:
    // a second build fails as the first did, only later.
    ...(STACK
      ? [
          {
            name: "stack-up",
            testDir: "./e2e/stack",
            testMatch: "stack.setup.ts",
            retries: 0,
            teardown: "stack-down",
          },
          {
            name: "stack-down",
            testDir: "./e2e/stack",
            testMatch: "stack.teardown.ts",
            retries: 0,
          },
          {
            name: "stack",
            testDir: "./e2e/stack",
            dependencies: ["stack-up"],
            use: { ...CHROMIUM, baseURL: STACK_URL },
          },
        ]
      : []),
  ],
  webServer: {
    command: "pnpm dev",
    url: `http://localhost:${DEV_PORT}`,
    reuseExistingServer: !process.env.CI,
  },
})
