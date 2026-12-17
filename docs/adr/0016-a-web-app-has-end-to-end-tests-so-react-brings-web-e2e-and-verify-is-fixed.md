# A web app has end-to-end tests, so react brings web-e2e and verify is fixed

This workflow holds that a web app has end-to-end tests, and that an acceptance criterion is done only once it has been walked in a browser. E2e testing is part of building a web app, not an option a project takes up. Three things make that hold, where it used to depend on a project happening to have a `playwright.config.*`:

- **The react pack depends on `web-e2e`.** Installing `react` installs `web-e2e`, so the Playwright practices, the MSW skill and verify are always there. That includes the MSW skill that `react:component-testing` sends a component test to.
- **A react root requires a web-e2e root.** The react fragment's `requires` names `web-e2e` and its marker, `playwright.config.ts`. Setup enables `web-e2e` with `react`. Until the project has a web-e2e root, in the react root or in an e2e package beside it, setup names the missing config as a step by hand, and `/core:setup --check` reports it as drift. Setup doesn't write the config, since only the project knows its base URL, its dev server and its viewports.
- **Verify is fixed once its engine is there.** With a web-e2e stack, the sign-off runs verify whether `signOff.gates` lists it or not, and the plan marks it fixed. Since ADR 0041 a desktop stack is verify's other engine: its verify walks the Electron app and supersedes the web-e2e walk of the SPA inside it, and the plan names each stack's verify skill. Without one, verify stays an engine gate that fails when listed with no stack to run on. The other gates stay selectable. They are checks a project chooses, while verify is how a web app's acceptance criteria are judged done.

## Considered options

- **Keep web-e2e opt-in through detection.** That was the old behaviour. A React project without Playwright got no e2e conventions and no MSW skill, and it could sign off changes nobody had walked in a browser.
- **Keep verify selectable once e2e is mandatory.** That is faster on a small change, but the acceptance criteria would then be judged by reading code alone, which is what verify exists to replace.
- **Have setup write a Playwright config.** Setup would have to guess the dev server, the base URL and the viewports, and a wrong guess looks like a working setup.
