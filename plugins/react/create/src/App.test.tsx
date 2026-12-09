import { render, screen } from "@testing-library/react"
import { App } from "./App"

it("greets the user", () => {
  // Given the app, When it renders
  render(<App />)
  // Then the heading is shown
  expect(screen.getByRole("heading", { name: "Project ready!" })).toBeVisible()
})
