import { handleGreet } from "../../../src/api/generated/msw.gen"

// The example endpoint's greeting, which the starter screen shows.
export const greetings = [handleGreet({ body: { message: "Hello, world!" } })]
