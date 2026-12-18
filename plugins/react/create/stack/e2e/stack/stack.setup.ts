import { test as setup } from "@playwright/test"
import { stackUp } from "./support/stack"

setup("the stack is up on a fresh database", async () => {
  // Building the images is most of it, and a cold build downloads every dependency.
  setup.setTimeout(15 * 60_000)
  await stackUp()
})
