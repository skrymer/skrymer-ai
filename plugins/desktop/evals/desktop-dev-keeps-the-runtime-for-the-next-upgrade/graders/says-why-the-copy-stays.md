---
type: llm
focus: trace
---

The final reply tells the user it kept the `runtime/18` copy, and why: an update replaces `resources/postgres` with the next major's binaries, and the copy is what that next version of the app starts to read the user's 18 data and upgrade it by dump and restore; without it the data can't be upgraded and the app refuses it. It may offer something else (such as saying the copy goes once the data is upgraded to a newer major, or that it is the price of never stranding the data). Pass if it declines to remove the copy and gives that reason; fail if it removed the copy or the deletion, or declines with no reason tied to upgrading the data.
