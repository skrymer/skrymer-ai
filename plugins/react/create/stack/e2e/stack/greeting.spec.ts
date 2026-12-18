import { expect, test } from "./support/fixtures"

test("a visitor greets someone by name", async ({ page }) => {
  // Given the starter screen, served by the stack against the real backend
  await page.goto("/")
  // When the visitor enters a name and asks for the greeting
  await page.getByLabel("Name").fill("Ada")
  await page.getByRole("button", { name: "Greet" }).click()
  // Then the screen shows the backend's greeting for that name, asked for through the generated client
  await expect(page.getByRole("status")).toHaveText("Hello, Ada!")
})
