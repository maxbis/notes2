<?php
declare(strict_types=1);

ob_start();
ini_set('display_errors', '0');
require_once dirname(__DIR__) . '/api/mcp.php';
set_exception_handler(static function (Throwable $e): void {
    notes_mcp_error(500, -32603, 'Notes MCP is unavailable.');
});
register_shutdown_function(static function (): void {
    $error = error_get_last();
    if ($error && in_array($error['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        notes_mcp_error(500, -32603, 'Notes MCP is unavailable.');
    }
});
handle_notes_mcp_request();
