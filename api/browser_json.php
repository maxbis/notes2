<?php
declare(strict_types=1);

require_once __DIR__ . '/error_handler.php';

// The external Bearer-token endpoint has its own body limits and error contract.
function notes_request_data(): array
{
    $data = json_decode(file_get_contents('php://input'), true);
    if (!is_array($data)) {
        __notes_json_error(400, 'Invalid JSON');
    }
    return $data;
}

function notes_send_json(array $payload, ?int $status = null): void
{
    if ($status !== null) http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}
