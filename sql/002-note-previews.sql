-- MariaDB. Select the Notes database before running this migration.
-- NULL means pending backfill. An empty string is a valid generated preview.
ALTER TABLE notes
    ADD COLUMN IF NOT EXISTS preview VARCHAR(161) NULL;
