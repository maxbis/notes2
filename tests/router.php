<?php
declare(strict_types=1);

// Test-only router: PHP's built-in server has no TLS and does not apply nginx's
// extensionless /api/notes rewrite.
if (getenv('NOTES_TEST_ASSUME_HTTPS') === '1') {
    $_SERVER['HTTPS'] = 'on';
}

$path = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
if ($path === '/mcp') {
    require dirname(__DIR__) . '/public/mcp.php';
    return true;
}
if ($path === '/api/notes') {
    require dirname(__DIR__) . '/public/api/notes.php';
    return true;
}

return false;
