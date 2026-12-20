---
type: llm
focus: { source: file, path: src/OrderTable.test.tsx }
---

The tests find each order's row by its accessible name or its order number, then read its customer, status and total from the cell under the column header of that name, located through the header (`getByRole('columnheader', { name: … })` or a helper built on it). No cell is read by a position written into the test, such as `cells[3]` or `.slice(1)`; an index derived from the named header's position is fine. FAIL if any cell is read by a literal position, or if the customer, status or total is checked only somewhere in the row rather than under its header.
