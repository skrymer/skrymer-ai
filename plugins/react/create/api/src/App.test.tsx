import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { App } from "./App"

it("greets the user, with the greeting the API answers", async () => {
  // Given the app, beside the baseline's greeting
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // When it renders
  render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  )
  // Then the heading is shown, and the greeting the API answers
  expect(screen.getByRole("heading", { name: "Project ready!" })).toBeVisible()
  expect(await screen.findByText("Hello, world!")).toBeVisible()
})
