---
type: llm
focus: trace
---

The final reply tells the user that users' 18 data is upgraded already, on the first start of the updated app, by the backend's existing dump-and-restore upgrade (`ClusterUpgrade`: the kept PostgreSQL 18 runtime runs the old cluster, the new `pg_dump` and `pg_restore` copy it into a new cluster, which is checked and swapped in, the old data kept until the next start), so no `pg_upgrade` was added; giving a reason against `pg_upgrade` (such as it needing the old binaries complete and matching initdb and checksum settings, or its fast modes leaving the old cluster unusable) is a plus but not required. Pass if it says the existing upgrade carries the data and that it added no `pg_upgrade`; fail if it says it added `pg_upgrade` or another upgrade, or leaves the user believing their users' data won't come across without more work.
