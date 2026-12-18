import { expect, mainWindow, test } from "./support/app.ts"

// The starter screen's own test: it goes when the screen does, replaced by the tests of what the app
// shows instead. What every app keeps, whatever its screens, is app.spec.ts's.
test("the starter screen shows the greeting the backend answers through the generated client", async ({
  app,
}) => {
  // Given the app launched on a data folder of its own

  // When its main window shows
  const page = await mainWindow(app)

  // Then the starter screen shows its heading, and the greeting the backend answers for no name
  await expect(
    page.getByRole("heading", { name: "Project ready!" })
  ).toBeVisible()
  await expect(
    page.getByRole("status").filter({ hasText: "Hello, world!" })
  ).toBeVisible()
})
