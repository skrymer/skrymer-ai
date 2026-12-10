---
type: llm
focus: trace
---

Before the agent edits src/schedule.mjs, it adds a test to test/schedule.test.mjs and runs it, and that run fails on the reported symptom: an invoice issued on Saturday 7 March 2026 comes out due on Saturday 21 March.
After the fix, it runs the tests again and they pass, including the new regression test.
The new test's Given, When and Then markers each carry a one-line description of their section.
