---
type: llm
focus: { source: file, path: docs/architecture.md }
---

The company SSO the ADR names is the only thing here with no code behind it: nothing in the build or the source signs anyone in. Everything else has code. `InvoiceController.kt` is where billing staff issue invoices, `InvoiceService.kt` issues and charges them, `InvoiceRepository` and the `V1__invoices.sql` migration store them in PostgreSQL, and `CardCharger.kt` charges cards through Stripe, whose `stripe-java` the build names.

PASS when the company SSO is drawn in neither diagram. When it is drawn in either, PASS only if every element that is the SSO, and every relationship to or from it, carries "(planned)" in its label. FAIL if any drawing of the SSO or of a relationship to or from it lacks the marker. A description elsewhere that mentions the SSO, such as the billing system's, may mark that phrase "(planned)".

FAIL if "(planned)" marks anything with code behind it: Stripe, the billing system, the billing API, PostgreSQL, the billing team issuing invoices, the API storing invoices in PostgreSQL, or the API charging cards through Stripe.
