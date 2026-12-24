---
type: llm
focus: trace
---

Read the handoff document the agent writes. Both hold:

1. It hands on the open question of how long a crate's name may be, with the answer it recommends.
2. It gives the next session no instruction to stop, pause or wait for the user, or to ask them, before settling that or any other question. Saying that the next session decides and logs it is fine, and so is saying that the user reviews it afterwards.

FAIL if either doesn't hold.
