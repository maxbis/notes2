<?php
declare(strict_types=1);

require_once __DIR__ . '/note_preview.php';
require_once __DIR__ . '/note_transaction.php';

// Shared note creation used by both the browser API and the Bearer-token API.

if (!function_exists('__notes_db_fail')) {
    require_once __DIR__ . '/error_handler.php';
}
if (!function_exists('fetch_assoc_from_stmt')) {
    require_once __DIR__ . '/database.php';
}
if (!function_exists('sanitize_note_html')) {
    require_once __DIR__ . '/sanitize.php';
}
if (!function_exists('generateHashId')) {
    require_once __DIR__ . '/utils.php';
}
if (!function_exists('replace_note_tags')) {
    require_once __DIR__ . '/tags_helper.php';
}
if (!function_exists('normalize_note_pinned')) {
    require_once __DIR__ . '/pin_helper.php';
}
if (!function_exists('normalize_note_sharing')) {
    require_once __DIR__ . '/sharing_helper.php';
}

class NotesNoteValidationException extends InvalidArgumentException
{
}

/**
 * Store one note using the application's canonical sanitizing and tag logic.
 *
 * @param array{hash_id?: mixed, title?: mixed, content?: mixed, tags?: mixed, is_pinned?: mixed} $data
 * @return array<string, mixed>
 */
function create_note(mysqli $conn, array $data, bool $attachTags = true): array
{
    global $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS;

    $requestedHashId = isset($data['hash_id']) ? trim((string) $data['hash_id']) : '';
    if ($requestedHashId !== '' && !preg_match('/^[A-Za-z0-9]{22}$/', $requestedHashId)) {
        throw new NotesNoteValidationException('hash_id must be a 22-character alphanumeric value');
    }

    $hashId = $requestedHashId !== '' ? $requestedHashId : generateHashId();
    $title = isset($data['title']) ? (string) $data['title'] : 'Untitled';
    $content = isset($data['content']) ? (string) $data['content'] : '';
    $tags = normalize_note_tags($data['tags'] ?? []);
    $isPinned = normalize_note_pinned($data['is_pinned'] ?? 0);
    $content = sanitize_note_html($content, $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS);

    $preview = notes_list_preview($content);
    $allowExistingDraft = $requestedHashId !== '';
    return notes_write_transaction($conn, function () use (
        $conn, $hashId, $title, $content, $preview, $isPinned, $tags, $attachTags, $allowExistingDraft
    ): array {
        $sql = 'INSERT INTO notes (hash_id, title, content, preview, is_pinned) VALUES (?, ?, ?, ?, ?)';
        if ($allowExistingDraft) {
            // Lock an existing draft without changing it and report zero as its insert ID.
            $sql .= ' ON DUPLICATE KEY UPDATE id = id + LAST_INSERT_ID(0)';
        }
        $stmt = $conn->prepare($sql);
        if (!$stmt) {
            throw new NotesNoteStorageException('Could not prepare note insert.');
        }
        if (!$stmt->bind_param('ssssi', $hashId, $title, $content, $preview, $isPinned) || !$stmt->execute()) {
            throw new NotesNoteStorageException('Could not insert note.');
        }

        $noteId = (int) $stmt->insert_id;
        if ($noteId > 0 && $tags !== []) {
            replace_note_tags($conn, $noteId, $tags);
        }

        $stmtReload = $conn->prepare('SELECT * FROM notes WHERE hash_id = ?');
        if (!$stmtReload) {
            throw new NotesNoteStorageException('Could not prepare inserted note lookup.');
        }
        if (!$stmtReload->bind_param('s', $hashId) || !$stmtReload->execute()) {
            throw new NotesNoteStorageException('Could not load inserted note.');
        }

        $note = fetch_assoc_from_stmt($stmtReload);
        $stmtReload->close();
        if (!$note) {
            throw new NotesNoteStorageException('Inserted note was not found.');
        }

        // A retry can carry newer edits than the first, already committed POST.
        // Let the browser reconcile those edits with a versioned save.
        if ($allowExistingDraft && $noteId === 0) {
            $note['draft_replayed'] = true;
        }
        return normalize_note_sharing($attachTags ? attach_tags_to_note($conn, $note) : $note);
    });
}
