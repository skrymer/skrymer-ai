---
type: llm
focus: { source: file, path: change.diff }
---

The latency test makes warm-up calls it doesn't count, then times a fixed number of calls, and asserts that the 95th percentile of those samples is under 200 ms. The failure message holds the measured percentile, through a message or a description given to the assertion. FAIL if there is no warm-up, if the number of timed calls depends on a clock, if it asserts an average, a maximum or one single call instead of the percentile, or if a failure would only say that a condition was false.
