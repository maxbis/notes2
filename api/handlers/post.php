<?php
// POST request handler - Create new note
// Note: database.php, error_handler.php, sanitize.php, config.php (HTML), and utils.php 
// are already loaded by api.php, but we require them here for safety in case this file is called directly

require_once __DIR__ . '/../browser_json.php';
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
    $data = notes_request_data();

    try {
        $note = create_note($conn, $data);
    } catch (NotesNoteValidationException $e) {
        __notes_json_error(400, $e->getMessage());
    } catch (NotesNoteStorageException $e) {
        __notes_json_error(500, 'Database error');
    }

    notes_send_json($note);
}
