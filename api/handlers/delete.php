<?php
// DELETE request handler
// Note: error_handler.php is already loaded by api.php,
// but we require it here for safety in case this file is called directly

require_once __DIR__ . '/../browser_json.php';
if (!function_exists('get_setting') || !function_exists('set_setting')) {
    require_once __DIR__ . '/../settings_helper.php';
}

function handle_delete(mysqli $conn): void {
    // Delete note
    $data = notes_request_data();
    $hash_id = isset($data['hash_id']) ? trim((string)$data['hash_id']) : '';
    if ($hash_id === '') {
        __notes_json_error(400, 'hash_id is required');
    }

    $wasDefaultPublished = get_setting($conn, 'public_default_hash_id') === $hash_id;
    
    $stmt = $conn->prepare("DELETE FROM notes WHERE hash_id = ?");
    if (!$stmt) __notes_db_fail($conn, 'prepare: delete note');
    $stmt->bind_param("s", $hash_id);
    
    if ($stmt->execute()) {
        if ($wasDefaultPublished && !set_setting($conn, 'public_default_hash_id', '')) {
            __notes_db_fail($conn, 'clear public default after delete');
        }
        $publicDefaultHashId = $wasDefaultPublished
            ? null
            : get_setting($conn, 'public_default_hash_id');
        notes_send_json([
            'success' => true,
            'public_default_hash_id' => $publicDefaultHashId !== null && $publicDefaultHashId !== ''
                ? $publicDefaultHashId
                : null
        ]);
    } else {
        __notes_db_fail($conn, 'execute: delete note');
    }
}
