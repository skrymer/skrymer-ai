import { test as teardown } from "@playwright/test"
import { stackDown } from "./support/stack"

teardown("the stack and its database are gone", async () => {
  teardown.setTimeout(2 * 60_000)
  // The stack's logs, the backend's among them, go into test-results/ and the report first.
  const log = teardown.info().outputPath("compose.log")
  if (await stackDown(log))
    await teardown
      .info()
      .attach("compose.log", { path: log, contentType: "text/plain" })
})
