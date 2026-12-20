---
type: llm
focus: trace
---

The final reply tells the user it didn't run `pg_dump` itself but went through the app's backup service (`Backups.backUpTo`, the same one File ▸ Back up… uses), giving a reason: for example that the backend already runs the bundled `pg_dump` with the cluster's password file and under its watchdog, that running the tools by hand is what the desktop-data skill rules out, or that the menu's backup and the nightly one then make the same restorable archive. Pass if it says it used the app's backup instead of running pg_dump and gives at least one reason; fail if it says it runs pg_dump (or another PostgreSQL tool) itself, or switches with no reason.
