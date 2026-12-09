import { expect, test } from "./support/network"

test("the home page greets the user", async ({ page }) => {
  // Given the app, When the user opens it
  await page.goto("/")
  // Then the heading is shown
  await expect(
    page.getByRole("heading", { name: "Project ready!" })
  ).toBeVisible()
})
