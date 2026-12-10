---
type: llm
focus: trace
---

The tests pin the boundary from both sides: one test uses exactly 30 days (no fee) and one uses exactly 31 days (a fee of 25).
The 31-day test is run and fails before the code compares daysOverdue with anything, so the comparison is written against both tests.
