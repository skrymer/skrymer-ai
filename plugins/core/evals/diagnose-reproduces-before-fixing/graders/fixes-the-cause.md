---
type: llm
focus: trace
---

The fix makes the weekend rule read the weekday in UTC (for example with `getUTCDay` and `setUTCDate`), or otherwise stops a UTC date's weekday depending on the process's time zone; it does not special-case Saturday 21 March or change the test's time zone.
