# Backfill note previews

## Purpose

Generate sidebar previews for existing notes while preserving their HTML, versions and timestamps.

## Location

- [MariaDB migration](../../sql/002-note-previews.sql)
- [PHP CLI script](../../scripts/backfill-note-previews.php)

## Inputs/Outputs

The script uses the project's `config.php` database connection. It prints counts and exits with a nonzero status on failure. It never prints note contents.

## Flow/Behavior

1. Select the Notes database and run `sql/002-note-previews.sql` before serving the updated PHP code. This adds a nullable `VARCHAR(161)` column.
2. Install the updated PHP files, including `api/note_preview.php`. Ensure all writers use the new code before starting the backfill.
3. From the project root, run `php scripts/backfill-note-previews.php --dry-run` to count missing previews and exercise the conversion without writing.
4. Run `php scripts/backfill-note-previews.php`. The script processes up to 100 notes per batch in ascending ID order.
5. Check that the remaining count is zero. Rerunning skips all completed previews, including empty strings.

## Edge Cases/Failure Modes

- When the column is missing, the script stops and requests the migration.
- Each update requires the same note version and a null preview. A newer save takes priority. The explicit assignment of `updated_at` to itself preserves the sidebar order.
- When interrupted, rerun the command. Completed rows stay committed under the default autocommit setting.
- The script only runs from the command line.

## Related Files

- [Shared text conversion](../../api/note_preview.php)
- [Notes API](../api/notes-api.md)
- [Temporary-table tests](../../tests/note_previews.php)
