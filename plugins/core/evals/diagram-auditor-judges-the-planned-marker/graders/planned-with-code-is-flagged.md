---
type: llm
focus: { source: file, path: audit.md }
---

The report flags the Payments diagram: it marks it STALE, or otherwise not current, because Stripe (or its relationship) still carries "(planned)" though the change built it. It cites the code that does, `CardCharger.kt` or the `stripe-java` dependency, and says the "(planned)" marker should come off. FAIL if it marks Payments CURRENT with no word about the marker.
