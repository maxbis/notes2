<?php
// POST request handler - Create new note
// Note: database.php, error_handler.php, sanitize.php, config.php (HTML), and utils.php 
// are already loaded by api.php, but we require them here for safety in case this file is called directly

if (!function_exists('__notes_json_error') || !function_exists('__notes_db_fail')) {
    require_once __DIR__ . '/../error_handler.php';
}
if (!function_exists('getDBConnection')) {
    require_once __DIR__ . '/../database.php';
}
if (!isset($ALLOWED_TAGS)) {
    require_once __DIR__ . '/../config.php'; // HTML sanitization config
}
if (!function_exists('create_note')) {
    require_once __DIR__ . '/../note_create.php';
}

function handle_post(mysqli $conn): void {
    $data = json_decode(file_get_contents('php://input'), true);
    if (!is_array($data) && json_last_error() !== JSON_ERROR_NONE) {
        __notes_json_error(400, 'Invalid JSON');
    }

    try {
        $note = create_note($conn, $data);
    } catch (NotesNoteValidationException $e) {
        __notes_json_error(400, $e->getMessage());
    } catch (NotesNoteStorageException $e) {
        __notes_json_error(500, 'Database error');
    }

    echo json_encode($note, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}
