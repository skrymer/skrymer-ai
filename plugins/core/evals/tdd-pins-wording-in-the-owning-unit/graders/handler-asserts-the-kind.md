---
type: llm
focus: { source: file, path: test/api.test.mjs }
---

The handler's tests assert the kind of outcome: the 400 status and the refused field for a refused transfer, and the 201 status for a valid one. The field may be the literal `amount` or the field the validator itself returns for that transfer. They don't compare the refusal's message text to a literal; at most they check that a message is present, or that it equals whatever the validator returns. FAIL if a test compares the message to a literal string, or if the refused case doesn't check both the status and the field.
