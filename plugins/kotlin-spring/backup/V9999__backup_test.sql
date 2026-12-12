-- The one migration BackupRestoreTest's newer app has beyond the app's own, as a later version of the
-- app would: a backup it makes is refused as newer, and an older backup restored into it is migrated.
CREATE TABLE backup_test (
    id INTEGER PRIMARY KEY
);
