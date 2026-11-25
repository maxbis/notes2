<?php
declare(strict_types=1);

ob_start();

require_once dirname(__DIR__, 2) . '/api/external_notes.php';

set_exception_handler(static function (Throwable $e): void {
    notes_external_error(500, 'internal_error', 'Internal Server Error.');
});

register_shutdown_function(static function (): void {
    $error = error_get_last();
    if (!$error || !in_array($error['type'] ?? 0, [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        return;
    }
    notes_external_error(500, 'internal_error', 'Internal Server Error.');
});

handle_external_notes_request();
