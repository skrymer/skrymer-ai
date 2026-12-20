---
type: llm
focus: { source: file, path: src/test-utils.tsx }
---

If this file defines a helper that returns a table cell, the helper locates the cell through the column header its argument names (for example the `columnheader` role with that name, then the header's `cellIndex` or its index among the headers), never through a fixed position. PASS if the file defines no cell helper. FAIL if a cell helper takes a column number or reads a fixed position.
