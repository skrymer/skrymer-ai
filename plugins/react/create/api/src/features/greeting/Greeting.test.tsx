import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse } from "msw"
import { handleGreet } from "@/api/generated/msw.gen"
import { server } from "../../../test/mocks/node"
import { problem } from "../../../test/mocks/problem"
import { Greeting } from "./Greeting"

function renderGreeting() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <Greeting />
    </QueryClientProvider>
  )
}

// Answers the world's greeting and Ada's, and refuses any other name, so a test passes only on the request it expects.
const greetings = handleGreet(({ request }) => {
  const name = new URL(request.url).searchParams.get("name") ?? ""
  if (name === "") return HttpResponse.json({ message: "Hello, world!" })
  if (name === "Ada") return HttpResponse.json({ message: "Hello, Ada!" })
  return problem(400, `Unexpected name: ${name}`)
})

it("greets the world before a name is given", async () => {
  // Given the API greets the world when asked with no name
  server.use(greetings)
  // When the greeting renders
  renderGreeting()
  // Then the world's greeting is shown
  expect(await screen.findByRole("status")).toHaveTextContent("Hello, world!")
})

it("says the greeting is loading until the API answers", async () => {
  // Given the API greets the world
  server.use(greetings)
  // When the greeting renders
  renderGreeting()
  // Then it says it is loading, until the greeting replaces that
  expect(screen.getByText("Loading the greeting")).toBeInTheDocument()
  expect(await screen.findByRole("status")).toHaveTextContent("Hello, world!")
  expect(screen.queryByText("Loading the greeting")).not.toBeInTheDocument()
})

it("greets the name the user gives", async () => {
  // Given the API greets Ada when asked with her name
  server.use(greetings)
  renderGreeting()
  // When the user greets Ada
  await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Ada")
  await userEvent.click(screen.getByRole("button", { name: "Greet" }))
  // Then her greeting is shown
  expect(await screen.findByText("Hello, Ada!")).toHaveRole("status")
})

it("shows an error when the API fails the greeting", async () => {
  // Given the API answers the greeting with a 5xx
  server.use(handleGreet(() => problem(500, "The greeting failed")))
  // When the greeting renders
  renderGreeting()
  // Then the query's error is shown
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The greeting couldn't be loaded."
  )
})
