<?php
// PUT request handler - Update existing note
// Note: database.php, error_handler.php, sanitize.php, config.php (HTML), and utils.php 
// are already loaded by api.php, but we require them here for safety in case this file is called directly

require_once __DIR__ . '/../browser_json.php';
if (!function_exists('getDBConnection')) {
    require_once __DIR__ . '/../database.php';
}
if (!function_exists('sanitize_note_html')) {
    require_once __DIR__ . '/../sanitize.php';
}
if (!isset($ALLOWED_TAGS)) {
    require_once __DIR__ . '/../config.php'; // HTML sanitization config
}
if (!function_exists('generateHashId')) {
    require_once __DIR__ . '/../utils.php';
}
if (!function_exists('set_setting')) {
    require_once __DIR__ . '/../settings_helper.php';
}
if (!function_exists('replace_note_tags')) {
    require_once __DIR__ . '/../tags_helper.php';
}
if (!function_exists('normalize_note_pinned')) {
    require_once __DIR__ . '/../pin_helper.php';
}

require_once __DIR__ . '/../note_preview.php';
require_once __DIR__ . '/../note_transaction.php';
require_once __DIR__ . '/../note_groups.php';
require_once __DIR__ . '/../note_history.php';

function handle_put(mysqli $conn): void {
    // Update existing note or settings (e.g. public_default_hash_id)
    $data = notes_request_data();
    if (array_key_exists('set_public_default', $data)) {
        $value = $data['set_public_default'];
        $hashId = (is_string($value) && $value !== '') ? $value : null;
        if (!save_public_default($conn, $hashId)) {
            __notes_json_error(409, 'Only a Published note can become Default Published');
        }
        notes_send_json([
            'ok' => true,
            'public_default_hash_id' => $hashId
        ]);
        return;
    }
    if (array_key_exists('set_sharing', $data) && is_array($data['set_sharing'] ?? null)) {
        $payload = $data['set_sharing'];
        $hashId = isset($payload['hash_id']) ? trim((string)$payload['hash_id']) : '';
        $action = isset($payload['action']) ? (string)$payload['action'] : '';
        if ($hashId === '') {
            __notes_json_error(400, 'hash_id is required');
        }
        if (!in_array($action, ['publish', 'disable', 'regenerate'], true)) {
            __notes_json_error(400, 'Invalid sharing action');
        }

        $note = change_note_sharing($conn, $hashId, $action);
        if (!$note) __notes_json_error(404, 'Note not found');
        notes_send_json($note);
        return;
    }
    if (array_key_exists('set_pinned', $data) && is_array($data['set_pinned'] ?? null)) {
        $payload = $data['set_pinned'];
        $hashId = isset($payload['hash_id']) ? (string)$payload['hash_id'] : '';
        if ($hashId === '') {
            __notes_json_error(400, 'hash_id is required');
        }
        $isPinned = normalize_note_pinned($payload['is_pinned'] ?? 0);

        $stmtPin = $conn->prepare("UPDATE notes SET is_pinned = ?, version = version + 1 WHERE hash_id = ?");
        if (!$stmtPin) __notes_db_fail($conn, 'prepare: update is_pinned');
        $stmtPin->bind_param("is", $isPinned, $hashId);
        if (!$stmtPin->execute()) __notes_db_fail($conn, 'execute: update is_pinned');
        if ($stmtPin->affected_rows === 0) {
            notes_send_json(['error' => 'Note not found'], 404);
            return;
        }

        $stmtPinnedNote = $conn->prepare("SELECT * FROM notes WHERE hash_id = ?");
        if (!$stmtPinnedNote) __notes_db_fail($conn, 'prepare: reload pinned note');
        $stmtPinnedNote->bind_param("s", $hashId);
        if (!$stmtPinnedNote->execute()) __notes_db_fail($conn, 'execute: reload pinned note');

        $note = attach_tags_to_note($conn, fetch_assoc_from_stmt($stmtPinnedNote));
        notes_send_json($note);
        return;
    }
    try {
        if (isset($data['restore_version'])) {
            [$status, $response] = notes_history_restore($conn, $data['restore_version']);
            notes_send_json($response, $status);
            return;
        }
        if (isset($data['move_note'])) {
            [$status, $response] = move_note($conn, $data['move_note']);
            notes_send_json($response, $status);
            return;
        }
        if (isset($data['rename_group'])) {
            [$status, $response] = rename_note_group($conn, $data['rename_group']);
            notes_send_json($response, $status);
            return;
        }
        update_note_content($conn, $data);
    } catch (NotesNoteStorageException $e) {
        __notes_db_fail($conn, $e->getMessage());
    }
}

// Moves and undo only change the title, even when the editor has not loaded the body.
function move_note(mysqli $conn, mixed $move): array {
    $id = $move['hash_id'] ?? null;
    $version = $move['expected_version'] ?? null;
    $title = $move['title'] ?? null;
    if (!is_string($id) || $id === '' || !is_int($version) || $version < 1
        || !is_string($title) || preg_match('/^.{0,120}$/usD', $title) !== 1) {
        return [400, ['error' => 'Invalid move or title exceeds 120 characters.']];
    }

    return notes_write_transaction($conn, function () use ($conn, $id, $version, $title): array {
        $before = fetch_assoc_from_stmt(notes_history_query($conn,
            'SELECT * FROM notes WHERE hash_id = ? FOR UPDATE', 's', [$id]));
        if (!$before || (int) $before['version'] !== $version) {
            return [409, ['error' => 'This note changed or was deleted. Refresh before moving it.']];
        }
        if ($before['title'] !== $title) notes_history_checkpoint($conn, $before);
        $stmt = $conn->prepare('UPDATE notes SET title = ?, version = version + 1
            WHERE hash_id = ? AND version = ?');
        if (!$stmt || !$stmt->bind_param('ssi', $title, $id, $version) || !$stmt->execute()) {
            throw new NotesNoteStorageException('move note');
        }
        if (!$stmt->affected_rows) {
            return [409, ['error' => 'This note changed or was deleted. Refresh before moving it.']];
        }
        $stmt = $conn->prepare('SELECT hash_id, title, version, updated_at FROM notes WHERE hash_id = ?');
        if (!$stmt || !$stmt->bind_param('s', $id) || !$stmt->execute()) {
            throw new NotesNoteStorageException('reload moved note');
        }
        return [200, fetch_assoc_from_stmt($stmt)];
    });
}

// Both operations lock the note before changing the default setting.
function save_public_default(mysqli $conn, ?string $hashId): bool {
    return notes_write_transaction($conn, function () use ($conn, $hashId): bool {
        if ($hashId !== null) {
            $stmt = $conn->prepare('SELECT hash_id FROM notes
                WHERE hash_id = ? AND is_published = 1 AND public_token IS NOT NULL FOR UPDATE');
            if (!$stmt || !$stmt->bind_param('s', $hashId) || !$stmt->execute()) {
                throw new NotesNoteStorageException('validate public default');
            }
            if (!fetch_assoc_from_stmt($stmt)) return false;
        }
        if (!set_setting($conn, 'public_default_hash_id', $hashId)) {
            throw new NotesNoteStorageException('save public default');
        }
        return true;
    });
}

function change_note_sharing(mysqli $conn, string $hashId, string $action): ?array {
    return notes_write_transaction($conn, function () use ($conn, $hashId, $action): ?array {
        $token = $action === 'disable' ? null : generate_public_token();
        $published = (int) ($token !== null);
        $tokenSql = $action === 'publish' ? 'COALESCE(public_token, ?)' : '?';
        $stmt = $conn->prepare("UPDATE notes SET is_published = ?, public_token = $tokenSql WHERE hash_id = ?");
        if (!$stmt || !$stmt->bind_param('iss', $published, $token, $hashId) || !$stmt->execute()) {
            throw new NotesNoteStorageException('update sharing');
        }
        $reload = $conn->prepare('SELECT * FROM notes WHERE hash_id = ? FOR UPDATE');
        if (!$reload || !$reload->bind_param('s', $hashId) || !$reload->execute()) {
            throw new NotesNoteStorageException('reload shared note');
        }
        $note = fetch_assoc_from_stmt($reload);
        if (!$note) return null;
        if ($action === 'disable') {
            $clear = $conn->prepare("UPDATE settings SET value = '' WHERE name = 'public_default_hash_id' AND value = ?");
            if (!$clear || !$clear->bind_param('s', $hashId) || !$clear->execute()) {
                throw new NotesNoteStorageException('clear public default');
            }
        }
        return normalize_note_sharing(attach_tags_to_note($conn, $note));
    });
}

function update_note_content(mysqli $conn, array $data): void {
    global $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS;

    $hashId = $data['hash_id'];
    $title = $data['title'] ?? '';
    $content = $data['content'] ?? '';
    $tags = normalize_note_tags($data['tags'] ?? []);
    $content = sanitize_note_html($content, $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS);

    $preview = notes_list_preview($content);
    $expectedVersion = isset($data['expected_version']) ? (int)$data['expected_version'] : null;
    $forceOverwrite = isset($data['force_overwrite']) && $data['force_overwrite'];

    if (!$forceOverwrite && $expectedVersion === null) {
        notes_send_json(['error' => 'expected_version is required'], 400);
        return;
    }

    [$status, $response] = notes_write_transaction($conn, function () use (
        $conn, $data, $hashId, $title, $content, $preview, $tags, $expectedVersion, $forceOverwrite
    ): array {
        // Keep the note locked through version comparison, backup, and tag replacement.
        $stmtCurrent = $conn->prepare('SELECT * FROM notes WHERE hash_id = ? FOR UPDATE');
        if (!$stmtCurrent) {
            throw new NotesNoteStorageException('prepare: select current note');
        }
        if (!$stmtCurrent->bind_param('s', $hashId) || !$stmtCurrent->execute()) {
            throw new NotesNoteStorageException('execute: select current note');
        }
        $serverNote = fetch_assoc_from_stmt($stmtCurrent);
        $stmtCurrent->close();
        if (!$serverNote) {
            return [404, ['error' => 'Note not found']];
        }

        $serverVersion = (int) $serverNote['version'];
        if (!$forceOverwrite && $serverVersion !== $expectedVersion) {
            return [409, [
                'error' => 'conflict',
                'server_version' => $serverVersion,
                'expected_version' => $expectedVersion,
                'behind_by' => max(0, $serverVersion - $expectedVersion),
                'updated_at' => $serverNote['updated_at'],
                'title' => $serverNote['title'],
                'content' => $serverNote['content'],
            ]];
        }

        $noteId = (int) $serverNote['id'];
        notes_history_capture_changes($conn, $serverNote, $title, $content, $tags);
        if ($forceOverwrite && $expectedVersion !== null && $serverVersion > $expectedVersion) {
            copy_overwritten_note($conn, $serverNote);
        }

        $isPinned = normalize_note_pinned($data['is_pinned'] ?? $serverNote['is_pinned']);
        $stmt = $conn->prepare(
            'UPDATE notes SET title = ?, content = ?, preview = ?, is_pinned = ?, version = version + 1'
            . ' WHERE id = ?'
        );
        if (!$stmt) {
            throw new NotesNoteStorageException('prepare: update note');
        }
        if (!$stmt->bind_param('sssii', $title, $content, $preview, $isPinned, $noteId) || !$stmt->execute()) {
            throw new NotesNoteStorageException('execute: update note');
        }
        replace_note_tags($conn, $noteId, $tags);

        $stmtReload = $conn->prepare('SELECT * FROM notes WHERE id = ?');
        if (!$stmtReload) {
            throw new NotesNoteStorageException('prepare: reload updated note');
        }
        if (!$stmtReload->bind_param('i', $noteId) || !$stmtReload->execute()) {
            throw new NotesNoteStorageException('execute: reload updated note');
        }
        $note = fetch_assoc_from_stmt($stmtReload);
        $stmtReload->close();
        if (!$note) {
            throw new NotesNoteStorageException('Updated note was not found.');
        }

        return [200, normalize_note_sharing(attach_tags_to_note($conn, $note))];
    });

    notes_send_json($response, $status);
}

function copy_overwritten_note(mysqli $conn, array $note): void {
    $hashId = generateHashId();
    $suffix = ' (version overwritten)';
    // Reserve room for the suffix in the 120-character title column.
    $titleLimit = 120 - strlen($suffix);
    preg_match('/^.{0,' . $titleLimit . '}/us', $note['title'] ?? '', $titleMatch);
    $title = $titleMatch[0] . $suffix;
    $content = $note['content'] ?? '';
    $preview = notes_list_preview($content);
    $tags = load_note_tags_for_note_id($conn, (int) $note['id']);

    $stmt = $conn->prepare('INSERT INTO notes (hash_id, title, content, preview, version) VALUES (?, ?, ?, ?, 1)');
    if (!$stmt) {
        throw new NotesNoteStorageException('prepare: insert overwrite copy');
    }
    if (!$stmt->bind_param('ssss', $hashId, $title, $content, $preview) || !$stmt->execute()) {
        throw new NotesNoteStorageException('execute: insert overwrite copy');
    }
    if ($tags !== []) {
        replace_note_tags($conn, (int) $stmt->insert_id, $tags);
    }
}
