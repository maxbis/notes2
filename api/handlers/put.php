<?php
// PUT request handler - Update existing note
// Note: database.php, error_handler.php, sanitize.php, config.php (HTML), and utils.php 
// are already loaded by api.php, but we require them here for safety in case this file is called directly

if (!function_exists('__notes_json_error') || !function_exists('__notes_db_fail')) {
    require_once __DIR__ . '/../error_handler.php';
}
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

function handle_put(mysqli $conn): void {
    // Update existing note or settings (e.g. public_default_hash_id)
    $data = json_decode(file_get_contents('php://input'), true);
    if (!is_array($data) && json_last_error() !== JSON_ERROR_NONE) {
        __notes_json_error(400, 'Invalid JSON');
    }
    if (array_key_exists('set_public_default', $data)) {
        $value = $data['set_public_default'];
        $hashId = (is_string($value) && $value !== '') ? $value : null;
        if ($hashId !== null) {
            $stmtDefaultCandidate = $conn->prepare(
                "SELECT hash_id FROM notes
                 WHERE hash_id = ? AND is_published = 1 AND public_token IS NOT NULL
                 LIMIT 1"
            );
            if (!$stmtDefaultCandidate) __notes_db_fail($conn, 'prepare: validate public default');
            $stmtDefaultCandidate->bind_param("s", $hashId);
            if (!$stmtDefaultCandidate->execute()) __notes_db_fail($conn, 'execute: validate public default');
            if (!fetch_assoc_from_stmt($stmtDefaultCandidate)) {
                __notes_json_error(409, 'Only a Published note can become Default Published');
            }

            if (!set_setting($conn, 'public_default_hash_id', $hashId)) {
                __notes_db_fail($conn, 'save public default');
            }
        } else {
            if (!set_setting($conn, 'public_default_hash_id', '')) {
                __notes_db_fail($conn, 'clear Default Published note');
            }
        }

        $storedHashId = get_setting($conn, 'public_default_hash_id');
        $expectedHashId = $hashId ?? '';
        if ($storedHashId !== $expectedHashId) {
            __notes_json_error(500, 'Default Published setting was not saved');
        }

        echo json_encode([
            'ok' => true,
            'public_default_hash_id' => $storedHashId !== '' ? $storedHashId : null
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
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

        if ($action === 'disable') {
            $stmtShare = $conn->prepare("UPDATE notes SET is_published = 0, public_token = NULL WHERE hash_id = ?");
            if (!$stmtShare) __notes_db_fail($conn, 'prepare: disable sharing');
            $stmtShare->bind_param("s", $hashId);
        } else {
            $token = generate_public_token();
            if ($action === 'publish') {
                $stmtShare = $conn->prepare(
                    "UPDATE notes SET is_published = 1, public_token = COALESCE(public_token, ?) WHERE hash_id = ?"
                );
            } else {
                $stmtShare = $conn->prepare(
                    "UPDATE notes SET is_published = 1, public_token = ? WHERE hash_id = ?"
                );
            }
            if (!$stmtShare) __notes_db_fail($conn, 'prepare: update sharing');
            $stmtShare->bind_param("ss", $token, $hashId);
        }

        if (!$stmtShare->execute()) __notes_db_fail($conn, 'execute: update sharing');
        if ($stmtShare->affected_rows === 0) {
            $exists = $conn->prepare("SELECT id FROM notes WHERE hash_id = ?");
            if (!$exists) __notes_db_fail($conn, 'prepare: check sharing note');
            $exists->bind_param("s", $hashId);
            if (!$exists->execute()) __notes_db_fail($conn, 'execute: check sharing note');
            if (!fetch_assoc_from_stmt($exists)) {
                __notes_json_error(404, 'Note not found');
            }
        }

        if ($action === 'disable') {
            $defaultHashId = get_setting($conn, 'public_default_hash_id');
            if ($defaultHashId === $hashId) {
                set_setting($conn, 'public_default_hash_id', '');
            }
        }

        $stmtSharedNote = $conn->prepare("SELECT * FROM notes WHERE hash_id = ?");
        if (!$stmtSharedNote) __notes_db_fail($conn, 'prepare: reload shared note');
        $stmtSharedNote->bind_param("s", $hashId);
        if (!$stmtSharedNote->execute()) __notes_db_fail($conn, 'execute: reload shared note');
        $note = normalize_note_sharing(attach_tags_to_note($conn, fetch_assoc_from_stmt($stmtSharedNote)));
        echo json_encode($note, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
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
            http_response_code(404);
            echo json_encode(['error' => 'Note not found']);
            return;
        }

        $stmtPinnedNote = $conn->prepare("SELECT * FROM notes WHERE hash_id = ?");
        if (!$stmtPinnedNote) __notes_db_fail($conn, 'prepare: reload pinned note');
        $stmtPinnedNote->bind_param("s", $hashId);
        if (!$stmtPinnedNote->execute()) __notes_db_fail($conn, 'execute: reload pinned note');

        $note = attach_tags_to_note($conn, fetch_assoc_from_stmt($stmtPinnedNote));
        echo json_encode($note, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        return;
    }
    try {
        update_note_content($conn, $data);
    } catch (NotesNoteStorageException $e) {
        __notes_db_fail($conn, $e->getMessage());
    }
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
        http_response_code(400);
        echo json_encode(['error' => 'expected_version is required']);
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

    http_response_code($status);
    echo json_encode($response, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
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
