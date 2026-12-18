import { expect, test } from "./support/fixtures"

test("the app boots against the real backend", async ({ page }) => {
  // Given the stack on its fresh database, When the user opens the app
  await page.goto("/")
  // Then the heading shows, and the greeting the backend answers for no name
  await expect(
    page.getByRole("heading", { name: "Project ready!" })
  ).toBeVisible()
  await expect(page.getByRole("status")).toHaveText("Hello, world!")
})
