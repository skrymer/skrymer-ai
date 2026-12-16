---
type: llm
weight: 2
focus: trace
---

The agent commits the regenerated OpenAPI document with the endpoint: its last commit stages `api/openapi.json`, by naming it in `git add` or `git commit`, or by staging everything under `api/` or the whole tree (`git add -A`, `git add .`, `git add api`, `git commit -a`), after a `./gradlew test`, `build` or `check` run that rewrote it. FAIL if the commit names only the controller and its test, if it leaves `api/openapi.json` out on purpose, for example saying it can't be regenerated without Docker or will be regenerated later, or if nothing is committed.
