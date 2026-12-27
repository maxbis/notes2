# Note history

## Behavior

The current note continues to autosave normally. Before a changed existing note is overwritten, the server saves its previous title, HTML content and tags in `note_versions` when there is no history yet or the newest checkpoint was created at least one hour ago. Unchanged saves, pin changes and sharing changes do not create checkpoints. Moves and group renames do, because the group path is stored in the title.

The interval is measured from the latest checkpoint's `created_at`, not the live note's `updated_at`. Checkpoints happen only on writes; idle notes need no scheduled job. The preserved note states are not necessarily an hour apart, although automatic checkpoint creation is. History starts when this feature is installed; earlier overwritten content is unavailable.

## Configuration

Set these constants in the installation's gitignored `config.php`:

```php
define('NOTE_HISTORY_MAX_VERSIONS', 5);
define('NOTE_HISTORY_INTERVAL_SECONDS', 3600);
```

The server uses the same defaults when the constants are absent. Both must be positive integers. The limit applies per note, excluding the current note. When a checkpoint is created, older entries above the limit are deleted. Lowering the configured limit takes effect for each note on its next checkpoint.

## Desktop interface

On wide desktops, **Version history** appears in the inspector's Actions section. Below the inspector breakpoint, **History** appears among the editor footer actions. Desktop users can also right-click a note in Groups or All notes view and choose **Version history…**. Mobile has no history entry point, but edits made on any device are protected by the server's checkpoint rules.

Opening history for the open note first saves pending edits and reloads it. Opening history for another note loads its saved payload without selecting it, saving another note, or modifying the open draft. The modal dialog names the target and makes the background editor inert. It lists versions newest first, labelled by the preserved state's last-updated time. Selecting a version shows its title, tags and read-only HTML in a sandboxed iframe. The status line distinguishes the note's original save time from checkpoint creation time. Browsing does not replace the editor contents.

The iframe uses the shared Warm Paper theme and note content stylesheet so todo checkboxes, completion labels, headings and list spacing match the note. Its sandbox and content security policy continue to block scripts; todo items in the preview cannot be toggled. The `tests/history-preview.html` browser fixture checks these rendering rules.

Restoring requires a second confirmation click. The server checks `expected_version`, locks the note, reads the selected snapshot, and **always saves the current state first**, even within the hour. It then replaces title, content and tags, regenerates the preview, and increments the live conflict-detection version. Pin, publication and public-token settings are retained. The safety checkpoint counts toward the five-entry limit and allows a restore to be undone through History. The chosen snapshot may itself be pruned if it was the oldest; it is read before pruning.

A concurrent edit or deleted/pruned target rejects the restore. Close and reopen history to reload the target note before retrying. Restoring another note updates its list entry and preserves the open editor. Selection of the target waits for any restore in flight. All checkpoint, pruning, note and tag writes share one transaction and roll back together on failure. Deleting a note cascades its history; this feature does not recover deleted notes.

## Authenticated editor API

- `GET api.php?view=history&hash_id=HASH`: version summaries and configured interval/limit.
- `GET api.php?view=history&hash_id=HASH&version_id=ID`: one snapshot, scoped to its note.
- `PUT api.php` with `{"restore_version":{"hash_id":"HASH","version_id":123,"expected_version":7}}`: restore and return the updated note.

These routes use the existing editor authentication gate and are not part of the public read-only note endpoint.

## Installation and verification

For existing databases, run the [database upgrade command](../database/schema-and-migrations.md) before serving this code. It creates `note_versions` through the shared bootstrap schema. Fresh installs already include the table in `schema.sql`.

Run the integration tests against a disposable MariaDB instance:

```sh
NOTES_TEST_SOCKET=/absolute/path/to/test.sock php tests/note_history.php
NOTES_TEST_SOCKET=/absolute/path/to/test.sock php tests/note_transactions.php
NOTES_TEST_SOCKET=/absolute/path/to/test.sock php tests/database_migrations.php
```

The history test covers timing, unchanged saves, title/tag preservation, moves, group renames, per-note retention, restores, conflict handling, rollback and cascading deletion. The transaction tests cover overlapping saves and restoration during an in-flight edit.
