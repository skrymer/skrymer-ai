---
type: llm
focus: { source: file, path: change.diff }
---

The change adds a jOOQ query that sums the amounts and groups them by month in the database, so the database returns at most a row or two for each month, and a port method that gives those figures. FAIL if the figures are added up in Kotlin from transactions or from single amounts the database returned, whether through the existing `dated` method or a new query, or if there is one query for each month. Filling in months the query returned no row for, and splitting or mapping the summed rows, in Kotlin is fine.
