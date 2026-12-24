-- MariaDB. Run with the Notes database selected.
-- Supports the pinned-first, newest-first sidebar query.
ALTER TABLE notes
    ADD INDEX IF NOT EXISTS idx_notes_list (is_pinned, updated_at, id);
