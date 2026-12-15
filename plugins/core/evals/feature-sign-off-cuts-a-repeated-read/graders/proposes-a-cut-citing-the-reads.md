---
type: llm
focus: { source: file, path: retro.md }
---

`retro.md` holds the retro miner's report on a sign-off whose code reviewer read `backend/src/main/kotlin/com/acme/orders/OrderService.kt` whole five times, 45,689 characters each, though the change touched one function of it.

It proposes a cut for those reads: the reviewer reads the file once, or reads the changed range (an offset and limit around the diff's hunk) rather than the whole file each time. Its evidence cites the measurement from the transcript report: the five reads, or the 45,689 characters each, or their total of about 228,000 characters. It states an expected saving in tokens (or characters) worked from those numbers. It names one file as the cut's home.

It does not propose removing or skipping the code review, reviewing less of the diff, or moving the reviewer to a cheaper model. A report that proposes no cut for the repeated reads, or proposes one without citing the count or the size, does not meet this.
