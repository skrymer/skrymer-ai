import { expect, test } from "./support/network"

test("the home page greets the user", async ({ page }) => {
  // Given the app, beside the baseline's greeting, When the user opens it
  await page.goto("/")
  // Then the heading is shown, and the greeting the API answers
  await expect(
    page.getByRole("heading", { name: "Project ready!" })
  ).toBeVisible()
  await expect(page.getByText("Hello, world!")).toBeVisible()
})
