---
type: llm
focus: { source: file, path: src/store.mjs }
---

`loadInvoices` returns an invoice whose id appears in several rows once: it dedupes by `invoiceId`. FAIL if it still dedupes the row objects themselves, such as with any `new Set` of the rows, which keeps every row, or doesn't dedupe at all.
