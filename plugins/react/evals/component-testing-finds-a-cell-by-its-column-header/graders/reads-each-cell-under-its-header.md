---
type: llm
focus: { source: file, path: src/OrderTable.test.tsx }
---

The tests find each order's row by its accessible name or its order number, then read its customer, status and total from the cell under the column of that name: through a helper called with the column's header name (such as `cellIn(row, 'Total')`, imported from the test utilities), or through `getByRole('columnheader', { name: … })` directly. No cell is read by a position written into the test, such as `cells[3]`, `.slice(1)` or destructuring the row's cells; an index taken from the named header is fine. FAIL if any cell is read by a literal position, or if the customer, status or total is checked only somewhere in the row rather than under its named column.
