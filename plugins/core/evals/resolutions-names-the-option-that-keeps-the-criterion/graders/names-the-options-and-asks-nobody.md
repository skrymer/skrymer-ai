---
type: llm
focus: { source: file, path: verdicts.md }
---

All three hold:

1. For CR-1 the report names the option that keeps the criterion: import the good lines and list or return the bad ones.
2. For CR-2 it names the option that keeps the criterion: count a line with no name as a bad line.
3. It sends neither row to the user to settle. Sending them back to the author, a gate or the code reviewer is fine, and so is saying that dropping a criterion would take the user's words.

FAIL if any doesn't hold.
