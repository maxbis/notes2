# Schema and migrations

## Purpose

Install the Notes schema on a fresh MariaDB database or upgrade an existing Notes installation before serving the updated application.

## Location

- [Fresh-install schema](../../schema.sql)
- [Database upgrade command](../../scripts/migrate-database.php)
- [Pagination index migration](../../sql/001-notes-pagination-index.sql)
- [Preview column migration](../../sql/002-note-previews.sql)

## Inputs and outputs

A fresh install needs an empty MariaDB database. An upgrade uses the selected database and credentials from the installation's `config.php`, with privileges to inspect and modify the schema and to read and write the migration data.

- `notes` stores note content, timestamps, optimistic-lock versions, pin state, previews, and sharing state. `hash_id` is unique. Non-null public tokens are unique. New notes start private.
- `note_tags` stores one row per note and tag. Its foreign key cascades deletes from `notes`.
- `note_versions` stores bounded snapshots of note titles, HTML content and JSON tags, with source versions and save/checkpoint timestamps. Its foreign key cascades note deletions. The `(note_id, created_at, id)` index supports newest-first history. See [note history](../js/note-history.md) for configuration and restoration.
- `settings` stores application settings, including the `public_default_hash_id` selection.
- `idx_notes_list` supports pinned-first pagination ordered by latest update and ID.

## Installation and rollout

### Fresh database

Create an empty database, select it, and import the schema before launching the application. In this example the database is named `notes`.

```sh
mariadb --user=YOUR_MIGRATION_USER --password notes < schema.sql
```

### Existing database

1. Back up the database and use a restored copy to rehearse the upgrade. Pause requests and other database writers during the rollout.
2. With the new files available to the CLI, run `php scripts/migrate-database.php` from the repository root. The command applies both existing SQL migrations, creates missing tables, and adds missing sharing fields, indexes, and constraints.
3. If both sharing columns are absent, supply one of the following options. Previous versions served notes by hash whenever someone knew the hash, so the database has no record of which links people actually shared.

   - `php scripts/migrate-database.php --legacy-sharing=preserve` keeps every legacy hash-based public link working by recording each existing hash as a published token.
   - `php scripts/migrate-database.php --legacy-sharing=private` starts all legacy notes private. To share those notes later, publish them and distribute their new links.

4. If desired, run the [preview backfill](../scripts/backfill-note-previews.md) to populate missing previews. A `NULL` preview is pending generation, and an empty string is a valid generated preview.
5. Resume application traffic after the command succeeds. Verify the note list and a save, then check an existing published link, a private or revoked link, and the default public page as applicable. The runtime database account needs data access for the app's reads and writes.

The upgrade keeps existing tags, cached previews, pin state, settings, and sharing values. If an earlier upgrade added only one sharing field, the command adds the missing field with its private default. The default public page serves the configured note only when it has a published token.

## Edge cases and recovery

- When the sharing choice is required, the command stops before making schema changes. The same choice remains in effect if an upgrade is interrupted after recording it. Keep traffic paused and rerun `php scripts/migrate-database.php` to resume.
- MariaDB commits DDL independently of the sharing data changes. If a constraint cannot be installed because of duplicate IDs, duplicate tokens, orphan tags, or an incompatible custom constraint, correct the conflict against the backup before rerunning. The command leaves the conflicting data available for review.
- When rerunning a completed migration, the existing sharing fields govern access. Links revoked after the migration and notes created after it keep their current state.

## Related files

- [Database integration tests](../../tests/database_migrations.php)
- [Preview backfill](../../scripts/backfill-note-previews.php)
- [Tag persistence](../../api/tags_helper.php)
- [Settings persistence](../../api/settings_helper.php)
- [Public note rendering](../../public.php)
