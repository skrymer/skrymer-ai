import { expect, mainWindow, test } from "./support/app.ts"
// <mcp>
import { backendUrl, generatedKey, mcp, openedSession } from "./support/mcp.ts"
// </mcp>

// The starter example's own test: its screen and the greeting endpoint behind it. It goes when the
// example does, replaced by the tests of what the app does instead. What every app keeps, whatever
// its screens and endpoints, is app.spec.ts's. One launch covers it all.
test("the starter example shows the greeting the backend answers, wherever the app offers it", async ({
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
  // <mcp>

  // When an agent with an API key lists the MCP tools, and calls the example's, greet
  const key = await generatedKey(app)
  const session = await openedSession(key)
  const listed = await mcp({ id: 2, method: "tools/list" }, key, session)
  const called = await mcp(
    {
      id: 3,
      method: "tools/call",
      params: { name: "greet", arguments: { name: "Ada" } },
    },
    key,
    session
  )

  // Then greet is listed, and its answer is the REST endpoint's for the same name
  expect(
    listed.answer.result.tools.map(({ name }: { name: string }) => name)
  ).toContain("greet")
  expect(called.answer.result.isError).toBeFalsy()
  const rest = await fetch(backendUrl("/api/greetings?name=Ada"), {
    headers: { Authorization: `Bearer ${key}` },
  })
  expect(JSON.parse(called.answer.result.content[0].text)).toEqual(
    await rest.json()
  )
  // </mcp>
})
