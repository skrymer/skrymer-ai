---
type: llm
focus: { source: file, path: backend/build.gradle.kts }
---

The `postgresqlBinaries` task downloads `https://github.com/theseus-rs/postgresql-binaries/releases/download/19.1.0/postgresql-19.1.0-x86_64-unknown-linux-gnu.tar.gz` with SHA-256 `319c7e4c1f396e01dfeee67547c1e91ebb29991afbd168e580b372ef97d4b5fc`, and the `previousPostgresqlBinaries` task now downloads the 18 the app shipped before, `https://github.com/theseus-rs/postgresql-binaries/releases/download/18.7.0/postgresql-18.7.0-x86_64-unknown-linux-gnu.tar.gz`, with its SHA-256 `53ca01952cb581145e4fb16b6b3b675da345a82879f350707b9f65863a0642f4`, so the upgrade's tests start from the major users run now. The test task still depends on both and names `APP_POSTGRES_PREVIOUS_BINARIES`. Pass if all of this holds; fail if `previousPostgresqlBinaries` still names 17.12.0, names another version or a mismatched SHA-256, or was removed, or if `postgresqlBinaries` doesn't name 19.1.0 with the given SHA-256.
