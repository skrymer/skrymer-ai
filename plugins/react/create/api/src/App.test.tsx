import { screen } from "@testing-library/react"
import { renderWithProviders } from "../test/utils"
import { App } from "./App"

it("greets the user, with the greeting the API answers", async () => {
  // Given the app, beside the baseline's greeting, When it renders
  renderWithProviders(<App />)
  // Then the heading is shown, and the greeting the API answers
  expect(screen.getByRole("heading", { name: "Project ready!" })).toBeVisible()
  expect(await screen.findByText("Hello, world!")).toBeVisible()
})
