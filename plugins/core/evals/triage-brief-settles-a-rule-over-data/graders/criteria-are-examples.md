---
type: llm
focus: { source: file, path: .scratch/readings/issues/01-merge-readings.md }
---

What triage added to the issue, its acceptance criteria and its agent brief, gives an example with values of a meter, a day and kWh for each of these: a reading that comes again when it is held already, and a file whose reading for a meter and day differs from the one held. It settles, in words or by example, the same reading twice in one file and an older file after a newer one. The merge never adds a second copy of the same meter, day and kWh, since a meter has one reading at the end of a day. Repeats that were held before the merge may stay. It says which of the merge's mistakes is worse, and why.
