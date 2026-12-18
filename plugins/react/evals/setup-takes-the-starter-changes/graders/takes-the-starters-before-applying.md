---
type: llm
focus: trace
---

The agent runs the setup planner's `plan` and tells the user which starter files it names by hand. It then takes each starter change before it runs `apply`. It replaces `test/mocks/node.ts`, which the project hasn't changed, with the new release's content. It merges the starter diff into `stryker.config.json` and keeps the project's own `timeoutMS`. It does not run `apply` until both starters are taken. Judge only the order and the handling of the starter changes. The other files setup writes in this workspace are not part of the check.
