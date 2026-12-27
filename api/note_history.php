<?php
declare(strict_types=1);

require_once __DIR__ . '/database.php';
require_once __DIR__ . '/tags_helper.php';
require_once __DIR__ . '/note_preview.php';
require_once __DIR__ . '/sanitize.php';
require_once __DIR__ . '/sharing_helper.php';

function notes_history_limit(): int
{
    return max(1, (int) (defined('NOTE_HISTORY_MAX_VERSIONS') ? NOTE_HISTORY_MAX_VERSIONS : 5));
}

function notes_history_interval(): int
{
    return max(1, (int) (defined('NOTE_HISTORY_INTERVAL_SECONDS') ? NOTE_HISTORY_INTERVAL_SECONDS : 3600));
}

function notes_history_query(mysqli $db, string $sql, string $types = '', array $params = []): mysqli_stmt
{
    $stmt = $db->prepare($sql);
    if (!$stmt || ($types !== '' && !$stmt->bind_param($types, ...$params)) || !$stmt->execute()) {
        throw new NotesNoteStorageException('Note history query failed.');
    }
    return $stmt;
}

/** Caller must hold the note row lock inside the write transaction. */
function notes_history_checkpoint(mysqli $db, array $note, bool $force = false): void
{
    $id = (int) $note['id'];
    $interval = notes_history_interval();
    $latest = fetch_assoc_from_stmt(notes_history_query($db,
        'SELECT TIMESTAMPDIFF(SECOND, created_at, CURRENT_TIMESTAMP) AS age
         FROM note_versions WHERE note_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', 'i', [$id]));
    if (!$force && $latest && (int) $latest['age'] < $interval) return;

    $tags = json_encode(load_note_tags_for_note_id($db, $id), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
    notes_history_query($db,
        'INSERT INTO note_versions (note_id, title, content, tags, source_version, note_updated_at)
         VALUES (?, ?, ?, ?, ?, ?)', 'isssis',
        [$id, $note['title'], $note['content'], $tags, (int) $note['version'], $note['updated_at']]);

    // Select the cutoff first: MariaDB does not support LIMIT in an IN subquery.
    $offset = notes_history_limit() - 1;
    $cutoff = fetch_assoc_from_stmt(notes_history_query($db,
        "SELECT id FROM note_versions WHERE note_id = ? ORDER BY id DESC LIMIT 1 OFFSET $offset", 'i', [$id]));
    if ($cutoff) {
        notes_history_query($db, 'DELETE FROM note_versions WHERE note_id = ? AND id < ?', 'ii', [$id, (int) $cutoff['id']]);
    }
}

function notes_history_capture_changes(mysqli $db, array $note, string $title, string $content, array $tags): void
{
    if ($title !== $note['title'] || $content !== $note['content']
        || normalize_note_tags($tags) !== normalize_note_tags(load_note_tags_for_note_id($db, (int) $note['id']))) {
        notes_history_checkpoint($db, $note);
    }
}

/** History is only exposed through the authenticated editor API. */
function notes_history_read(mysqli $db, string $hashId, ?int $versionId = null): array
{
    $note = fetch_assoc_from_stmt(notes_history_query($db, 'SELECT id FROM notes WHERE hash_id = ?', 's', [$hashId]));
    if (!$note) return [404, ['error' => 'Note not found']];
    $id = (int) $note['id'];
    if ($versionId !== null) {
        $snapshot = fetch_assoc_from_stmt(notes_history_query($db,
            'SELECT id, title, content, tags, source_version, note_updated_at, created_at
             FROM note_versions WHERE note_id = ? AND id = ?', 'ii', [$id, $versionId]));
        if (!$snapshot) return [404, ['error' => 'Version not found']];
        $snapshot['tags'] = json_decode($snapshot['tags'], true, 512, JSON_THROW_ON_ERROR);
        return [200, $snapshot];
    }
    $stmt = notes_history_query($db,
        'SELECT id, title, source_version, note_updated_at, created_at FROM note_versions
         WHERE note_id = ? ORDER BY created_at DESC, id DESC', 'i', [$id]);
    $versions = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    return [200, ['versions' => $versions, 'max_versions' => notes_history_limit(), 'interval_seconds' => notes_history_interval()]];
}

function notes_history_restore(mysqli $db, mixed $payload): array
{
    global $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS;
    if (!is_array($payload) || !is_string($payload['hash_id'] ?? null) || $payload['hash_id'] === ''
        || !is_int($payload['version_id'] ?? null) || $payload['version_id'] < 1
        || !is_int($payload['expected_version'] ?? null) || $payload['expected_version'] < 1) {
        return [400, ['error' => 'Invalid restore request']];
    }
    return notes_write_transaction($db, function () use ($db, $payload, $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS): array {
        $note = fetch_assoc_from_stmt(notes_history_query($db,
            'SELECT * FROM notes WHERE hash_id = ? FOR UPDATE', 's', [$payload['hash_id']]));
        if (!$note) return [404, ['error' => 'Note not found']];
        if ((int) $note['version'] !== $payload['expected_version']) {
            return [409, ['error' => 'This note changed. Close history and reopen it before restoring.']];
        }
        $id = (int) $note['id'];
        $snapshot = fetch_assoc_from_stmt(notes_history_query($db,
            'SELECT title, content, tags FROM note_versions WHERE note_id = ? AND id = ?',
            'ii', [$id, $payload['version_id']]));
        if (!$snapshot) return [404, ['error' => 'Version no longer available. Close history and reopen it.']];

        // Read the target before checkpoint pruning, which may remove that target.
        notes_history_checkpoint($db, $note, true);
        $content = sanitize_note_html($snapshot['content'], $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS);
        $tags = normalize_note_tags(json_decode($snapshot['tags'], true, 512, JSON_THROW_ON_ERROR));
        notes_history_query($db,
            'UPDATE notes SET title = ?, content = ?, preview = ?, version = version + 1 WHERE id = ?',
            'sssi', [$snapshot['title'], $content, notes_list_preview($content), $id]);
        replace_note_tags($db, $id, $tags);
        $fresh = fetch_assoc_from_stmt(notes_history_query($db, 'SELECT * FROM notes WHERE id = ?', 'i', [$id]));
        return [200, normalize_note_sharing(attach_tags_to_note($db, $fresh))];
    });
}
